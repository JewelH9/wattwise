#pragma once
#include <Arduino.h>
#include <PZEM004Tv30.h>

#define PZEM_RX_PIN 16   // the ESP32 RECEIVES here  (wire this to the PZEM's TX)
#define PZEM_TX_PIN 17   // the ESP32 TRANSMITS here (wire this to the PZEM's RX)

struct SensorReading { float v, i, p, e; };   // volts, amps, watts, kWh

static PZEM004Tv30 g_pzem(Serial2, PZEM_RX_PIN, PZEM_TX_PIN);

inline void sensorBegin() {}
inline void sensorSaveEnergy() {}             // the PZEM keeps its own energy count

inline SensorReading sensorRead(uint32_t, float) {
  float v = g_pzem.voltage();
  float i = g_pzem.current();
  float p = g_pzem.power();
  float e = g_pzem.energy();
  // Reject failed reads and anything implausible instead of storing garbage.
  if (isnan(v) || isnan(i) || isnan(p) || isnan(e) || v < 50 || v > 300 || i < 0 || p < 0) {
    return { NAN, NAN, NAN, NAN };
  }
  return { v, i, p, e };
}