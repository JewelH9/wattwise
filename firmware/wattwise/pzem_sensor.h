#pragma once
#include <Arduino.h>

#define PZEM_RX_PIN 25   // ESP32 RECEIVES here  (wire to PZEM TX)
#define PZEM_TX_PIN 26   // ESP32 TRANSMITS here (wire to PZEM RX)

struct SensorReading { float v, i, p, e, f, pf; };   // volts, amps, watts, kWh, hertz, power factor

static const uint8_t PZEM_READ_CMD[8] = { 0xF8, 0x04, 0x00, 0x00, 0x00, 0x0A, 0x64, 0x64 };

inline void sensorBegin() {
  // Pull-up BEFORE Serial2.begin so it doesn't detach the UART RX pin
  pinMode(PZEM_RX_PIN, INPUT_PULLUP);
  Serial2.begin(9600, SERIAL_8N1, PZEM_RX_PIN, PZEM_TX_PIN);
}

inline void sensorSaveEnergy() {}             // PZEM stores cumulative kWh internally

inline uint16_t pzemCrc16(const uint8_t* data, size_t len) {
  uint16_t crc = 0xFFFF;
  for (size_t i = 0; i < len; i++) {
    crc ^= data[i];
    for (int b = 0; b < 8; b++) crc = (crc & 1) ? (crc >> 1) ^ 0xA001 : (crc >> 1);
  }
  return crc;
}

inline SensorReading sensorRead(uint32_t, float) {
  while (Serial2.available()) Serial2.read(); // flush stale bytes
  Serial2.write(PZEM_READ_CMD, 8);
  Serial2.flush();

  uint8_t buf[32];
  int len = 0;
  uint32_t t0 = millis();
  while (millis() - t0 < 500 && len < 25) {
    if (Serial2.available()) buf[len++] = Serial2.read();
  }

  if (len < 25 || buf[1] != 0x04 || buf[2] != 0x14) {
    Serial.printf("  [PZEM debug] received %d/25 bytes\n", len);
    return { NAN, NAN, NAN, NAN, NAN, NAN };
  }
  uint16_t crc = pzemCrc16(buf, 23);
  if (buf[23] != (crc & 0xFF) || buf[24] != (crc >> 8)) {
    Serial.println("  [PZEM debug] CRC mismatch, dropping frame");
    return { NAN, NAN, NAN, NAN, NAN, NAN };
  }

  float v = ((buf[3] << 8) | buf[4]) * 0.1f;
  uint32_t rawI = ((uint32_t)buf[7]  << 24) | ((uint32_t)buf[8]  << 16) | (buf[5]  << 8) | buf[6];
  uint32_t rawP = ((uint32_t)buf[11] << 24) | ((uint32_t)buf[12] << 16) | (buf[9]  << 8) | buf[10];
  uint32_t rawE = ((uint32_t)buf[15] << 24) | ((uint32_t)buf[16] << 16) | (buf[13] << 8) | buf[14];
  float i  = rawI * 0.001f;
  float p  = rawP * 0.1f;
  float e  = rawE * 0.001f;
  float f  = ((buf[17] << 8) | buf[18]) * 0.1f;     // 0.1 Hz resolution
  float pf = ((buf[19] << 8) | buf[20]) * 0.01f;    // 0.01 resolution

  if (v < 50.0f || v > 300.0f || i < 0.0f || p < 0.0f) {
    Serial.printf("  [PZEM debug] out-of-range V=%.1f I=%.2f P=%.1f\n", v, i, p);
    return { NAN, NAN, NAN, NAN, NAN, NAN };
  }
  if (f < 40.0f || f > 70.0f) f = 0.0f;             // 0 = unknown (the server stores it as empty)
  if (pf > 1.0f) pf = 0.0f;
  return { v, i, p, e, f, pf };
}