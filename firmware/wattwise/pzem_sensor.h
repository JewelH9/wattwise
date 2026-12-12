#pragma once
#include <Arduino.h>

#define PZEM_RX_PIN 25   // ESP32 RECEIVES here  (wire to PZEM TX)
#define PZEM_TX_PIN 26   // ESP32 TRANSMITS here (wire to PZEM RX)

struct SensorReading { float v, i, p, e; };   // volts, amps, watts, kWh

static const uint8_t PZEM_READ_CMD[8] = { 0xF8, 0x04, 0x00, 0x00, 0x00, 0x0A, 0x64, 0x64 };

inline void sensorBegin() {
  // Set pull-up BEFORE Serial2.begin so it doesn't detach the UART RX pin on ESP32 core 4.x
  pinMode(PZEM_RX_PIN, INPUT_PULLUP);
  Serial2.begin(9600, SERIAL_8N1, PZEM_RX_PIN, PZEM_TX_PIN);
}

inline void sensorSaveEnergy() {}             // PZEM stores cumulative kWh internally

inline SensorReading sensorRead(uint32_t, float) {
  while (Serial2.available()) Serial2.read(); // flush stale bytes
  Serial2.write(PZEM_READ_CMD, 8);
  Serial2.flush();

  uint8_t buf[32];
  int len = 0;
  uint32_t t0 = millis();
  while (millis() - t0 < 500 && len < 25) {
    if (Serial2.available()) {
      buf[len++] = Serial2.read();
    }
    
  }

  if (len < 25 || buf[1] != 0x04 || buf[2] != 0x14) {
    Serial.printf("  [PZEM debug] received %d/25 bytes\n", len);
    return { NAN, NAN, NAN, NAN };
  }

  float v = ((buf[3] << 8) | buf[4]) * 0.1f;
  uint32_t rawI = ((uint32_t)buf[7]  << 24) | ((uint32_t)buf[8]  << 16) | (buf[5]  << 8) | buf[6];
  uint32_t rawP = ((uint32_t)buf[11] << 24) | ((uint32_t)buf[12] << 16) | (buf[9]  << 8) | buf[10];
  uint32_t rawE = ((uint32_t)buf[15] << 24) | ((uint32_t)buf[16] << 16) | (buf[13] << 8) | buf[14];

  float i = rawI * 0.001f;
  float p = rawP * 0.1f;
  float e = rawE * 0.001f;

  if (v < 50.0f || v > 300.0f || i < 0.0f || p < 0.0f) {
    Serial.printf("  [PZEM debug] out-of-range V=%.1f I=%.2f P=%.1f\n", v, i, p);
    return { NAN, NAN, NAN, NAN };
  }
  return { v, i, p, e };
}