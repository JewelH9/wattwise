#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <esp_task_wdt.h>
#include <time.h>
#include "secrets.h"
#define USE_PZEM 0          // 0 = simulator, 1 = real PZEM sensor
#if USE_PZEM
  #include "pzem_sensor.h"
#else
  #include "simulator.h"
#endif

// ================= Configuration =================
const uint32_t SAMPLE_INTERVAL_MS = 10000;               // one reading every 10 s
const size_t   BUFFER_CAPACITY    = 360;                 // 1 hour of readings
const size_t   BATCH_MAX          = 20;                  // readings per HTTP call
const uint32_t WDT_TIMEOUT_S      = 30;
const uint32_t STUCK_RESTART_MS   = 30UL * 60 * 1000;    // online but nothing sent for 30 min
const uint32_t ENERGY_SAVE_MS     = 10UL * 60 * 1000;
const uint32_t MIN_VALID_EPOCH    = 1700000000;          // anything earlier = clock not set

// ================= Offline buffer =================
struct Sample { uint32_t ts; float v, i, p, e; };

class RingBuffer {
  Sample items[BUFFER_CAPACITY];
  size_t head = 0, n = 0;
 public:
  uint32_t dropped = 0;
  size_t count() const { return n; }
  void push(const Sample& s) {
    if (n == BUFFER_CAPACITY) {              // full: drop the OLDEST, keep the newest
      head = (head + 1) % BUFFER_CAPACITY;
      n--;
      dropped++;
    }
    items[(head + n) % BUFFER_CAPACITY] = s;
    n++;
  }
  const Sample& at(size_t k) const { return items[(head + k) % BUFFER_CAPACITY]; }
  void drop(size_t k) { head = (head + k) % BUFFER_CAPACITY; n -= k; }
};

// ================= State =================
RingBuffer buffer;
String   g_url;
char     g_payload[2600];                    // reused every time: no heap fragmentation
uint32_t lastSampleAt = 0, nextSendAt = 0, lastSuccessAt = 0;
uint32_t lastEnergySave = 0, lastWifiAttempt = 0;
uint8_t  failures = 0;

// ================= Helpers =================
void setupWatchdog() {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  esp_task_wdt_config_t cfg = { WDT_TIMEOUT_S * 1000, 0, true };
  if (esp_task_wdt_reconfigure(&cfg) != ESP_OK) esp_task_wdt_init(&cfg);
#else
  esp_task_wdt_init(WDT_TIMEOUT_S, true);
#endif
  esp_task_wdt_add(NULL);                    // watch this (the loop) task
}

void formatIso(uint32_t ts, char* out) {     // out needs 21+ bytes
  time_t t = ts;
  struct tm tmv;
  gmtime_r(&t, &tmv);
  strftime(out, 24, "%Y-%m-%dT%H:%M:%SZ", &tmv);
}

void startWifi() {
  WiFi.begin(WIFI_SSID, WIFI_PASS, WIFI_CHANNEL);
  lastWifiAttempt = millis();
}

void ensureWifi() {                          // non-blocking recovery
  if (WiFi.status() == WL_CONNECTED) return;
  if (millis() - lastWifiAttempt > 30000) {
    Serial.println("Wi-Fi down, reconnecting...");
    WiFi.disconnect();
    startWifi();
  }
}

// ================= Payload + HTTP =================
size_t buildPayload(size_t k) {
  size_t n = snprintf(g_payload, sizeof(g_payload),
    "{\"p_device_id\":\"%s\",\"p_device_key\":\"%s\",\"p_readings\":[", DEVICE_ID, DEVICE_KEY);
  for (size_t j = 0; j < k; j++) {
    const Sample& s = buffer.at(j);
    char iso[24];
    formatIso(s.ts, iso);
    n += snprintf(g_payload + n, sizeof(g_payload) - n,
      "%s{\"ts\":\"%s\",\"v\":%.1f,\"i\":%.2f,\"p\":%.1f,\"e\":%.4f}",
      j ? "," : "", iso, s.v, s.i, s.p, s.e);
  }
  n += snprintf(g_payload + n, sizeof(g_payload) - n, "]}");
  return n;
}

int postBatch(size_t k) {
  size_t len = buildPayload(k);
  WiFiClientSecure client;
  client.setInsecure();      // DEV ONLY: skips certificate checks. Pin the root CA before real deployment.
  HTTPClient http;
  if (!http.begin(client, g_url)) return -100;
  http.setTimeout(8000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("apikey", SUPABASE_KEY);
  int code = http.POST((uint8_t*)g_payload, len);
  if (code < 200 || code >= 300) {
    Serial.printf("  failed: %d (%s) %s\n", code,
                  HTTPClient::errorToString(code).c_str(), http.getString().c_str());
  }
  http.end();
  return code;
}

void trySend() {
  if (WiFi.status() != WL_CONNECTED) return;

  for (int round = 0; round < 5 && buffer.count() > 0; round++) {
    size_t k = buffer.count() < BATCH_MAX ? buffer.count() : BATCH_MAX;
    int code = postBatch(k);
    esp_task_wdt_reset();

    if (code >= 200 && code < 300) {               // success: clear what we sent
      buffer.drop(k);
      failures = 0;
      lastSuccessAt = millis();
      nextSendAt = 0;
      Serial.printf("  sent %u reading(s), %u left in buffer\n", (unsigned)k, (unsigned)buffer.count());
    } else if (code == 400 || code == 422) {       // our data is malformed: retrying can never help
      Serial.println("  batch rejected as invalid, dropping it");
      buffer.drop(k);
    } else {                                       // network/server/auth problem: keep data, back off
      if (failures < 255) failures++;
      uint32_t exp  = failures > 5 ? 5 : failures;
      uint32_t wait = 5000UL << exp;               // 10 s, 20 s, 40 s ... capped
      if (wait > 120000UL) wait = 120000UL;
      if (code == 401 || code == 403) wait = 60000UL;   // wrong key: no point hammering
      nextSendAt = millis() + wait;
      Serial.printf("  will retry in %lu s (buffered: %u)\n", wait / 1000, (unsigned)buffer.count());
      break;
    }
  }
}

// ================= Sampling =================
void takeSample() {
  time_t now = time(nullptr);
  if ((uint32_t)now < MIN_VALID_EPOCH) {
    Serial.println("Waiting for time sync...");
    return;
  }
  SensorReading r = sensorRead((uint32_t)now, SAMPLE_INTERVAL_MS / 1000.0f);
  if (isnan(r.v) || isnan(r.i) || isnan(r.p) || isnan(r.e)) {
    Serial.println("Sensor read failed, skipping this sample");
    return;
  }
  buffer.push({ (uint32_t)now, r.v, r.i, r.p, r.e });   // STORE FIRST, send second

  char iso[24];
  formatIso((uint32_t)now, iso);
  Serial.printf("[%s] P=%.0f W  V=%.1f  I=%.2f A  E=%.3f kWh | buffer=%u\n",
                iso, r.p, r.v, r.i, r.e, (unsigned)buffer.count());
}

void healthCheck() {
  // Only restart if we ARE online but sending is stuck. A restart wipes the RAM buffer,
  // so we never restart just because Wi-Fi is down.
  if (WiFi.status() == WL_CONNECTED && millis() - lastSuccessAt > STUCK_RESTART_MS) {
    Serial.println("Online but nothing sent for 30 min -> restarting");
    delay(100);
    ESP.restart();
  }
}

void testHost(const char* host) {
  WiFiClientSecure c;
  c.setInsecure();
  bool ok = c.connect(host, 443);
  char err[100] = "";
  int e = c.lastError(err, sizeof(err));
  Serial.printf("TLS %-34s : %s (err %d %s)\n", host, ok ? "ok" : "FAILED", e, err);
  c.stop();
}

void diagnose() {
  testHost("www.google.com");
  testHost("httpbin.org");
  testHost("aigcsrlmewoicdmalrxd.supabase.co");   // your project
  testHost("aigcsrlmewoicdmalrxd.supabase.co");   // second try: first handshakes can time out
}

// ================= Arduino entry points =================
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\n=== WattWise firmware v0.1 ===");

  setupWatchdog();
  sensorBegin();
  g_url = String(SUPABASE_URL) + "/rest/v1/rpc/ingest_readings";

  WiFi.mode(WIFI_STA);
  WiFi.persistent(false);
  WiFi.setAutoReconnect(true);
  startWifi();
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 20000) {
    delay(300);
    esp_task_wdt_reset();
    Serial.print(".");
  }
  Serial.println(WiFi.status() == WL_CONNECTED ? "\nWi-Fi connected" : "\nWi-Fi not ready, will keep trying");

  configTime(0, 0, "pool.ntp.org", "time.google.com");   // keep the clock in UTC
  t0 = millis();
  while ((uint32_t)time(nullptr) < MIN_VALID_EPOCH && millis() - t0 < 15000) {
    delay(300);
    esp_task_wdt_reset();
  }

  lastSuccessAt = lastEnergySave = millis();
  lastSampleAt = millis() - SAMPLE_INTERVAL_MS;       
  diagnose();
}

void loop() {
  esp_task_wdt_reset();
  ensureWifi();

  uint32_t now = millis();
  if (now - lastSampleAt >= SAMPLE_INTERVAL_MS) {
    lastSampleAt = now;
    takeSample();
  }
  if (buffer.count() > 0 && (int32_t)(millis() - nextSendAt) >= 0) {
    trySend();
  }
  if (now - lastEnergySave >= ENERGY_SAVE_MS) {
    sensorSaveEnergy();
    lastEnergySave = now;
  }
  healthCheck();
  delay(50);
}