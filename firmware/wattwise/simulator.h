#pragma once
#include <Arduino.h>
#include <Preferences.h>
#include <math.h>

// ---- Simulator settings ----
#define SIM_SPEED      1        // 1 = real time-of-day. Only raise for quick demos; it distorts the data.
#define TZ_OFFSET_SEC  19800    // IST = UTC+5:30
#define BTN_PIN        14       // button to GND ("inject fault")
#define POT_PIN        34       // potentiometer ("extra load"), ADC1 pin

struct SensorReading { float v, i, p, e, f, pf; };   // volts, amps, watts, kWh, hertz, power factor

static Preferences g_prefs;
static double   g_energyKwh = 0.0;
static bool     g_btnDown   = false;
static uint32_t g_btnSince  = 0;

inline void sensorBegin() {
  pinMode(BTN_PIN, INPUT_PULLUP);
  analogReadResolution(12);
  g_prefs.begin("wattwise", false);
  g_energyKwh = g_prefs.getFloat("energy", 0.0f);   // survive reboots
}

inline void sensorSaveEnergy() {
  g_prefs.putFloat("energy", (float)g_energyKwh);
}

// Later, a PZEM version of this function will return the same struct.
inline SensorReading sensorRead(uint32_t utcNow, float dtSec) {
  uint64_t simSecs = (uint64_t)(utcNow + TZ_OFFSET_SEC) * SIM_SPEED;
  uint32_t hour    = (simSecs % 86400) / 3600;

  float p = 5.0f;                                          // standby
  if ((simSecs % 2700) < 900) p += 150.0f;                 // fridge: 15 min on, 30 off
  if (hour >= 10 && hour < 22) p += 60.0f;                 // fan
  if (hour >= 18 && hour < 23) p += 40.0f;                 // lights
  bool acWindow = (hour >= 13 && hour < 16) || hour >= 22 || hour < 6;
  if (acWindow && (simSecs % 1800) < 1200) p += 1500.0f;   // AC compressor: 20 min on, 10 off

  int raw = analogRead(POT_PIN);
  if (raw < 60) raw = 0;                                   // dead zone: ADC is noisy at the low end
  p += raw / 4095.0f * 2000.0f;                            // pot = 0..2000 W extra load

  bool pressed = (digitalRead(BTN_PIN) == LOW);            // pressed = LOW (pull-up)
  if (pressed && !g_btnDown) g_btnSince = millis();
  g_btnDown = pressed;
  bool longPress = pressed && (millis() - g_btnSince > 3000);
  if (pressed) p += 1500.0f;                               // fault: sudden big load

  p *= 1.0f + random(-300, 301) / 10000.0f;                // +/-3% noise

  float v = longPress ? 180.0f                             // hold > 3 s: voltage sag
                      : 230.0f + 3.0f * sinf(simSecs / 573.0f);
  v += random(-8, 9) / 10.0f;

  float i = p / (v * 0.9f);                                // power factor ~0.9
  g_energyKwh += p * dtSec / 3600000.0;                    // W x s -> kWh

  return { v, i, p, (float)g_energyKwh, 50.0f + random(-5, 6) / 100.0f, 0.90f };
}