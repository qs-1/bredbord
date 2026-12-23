// What sensor libraries share: readings in the same units, whatever they come from. Written for Bredbord, with the
// names sketches use of Adafruit's library of the same name.
#pragma once
#include <Arduino.h>

#define SENSORS_GRAVITY_EARTH (9.80665F)
#define SENSORS_GRAVITY_MOON (1.6F)
#define SENSORS_GRAVITY_SUN (275.0F)
#define SENSORS_GRAVITY_STANDARD (SENSORS_GRAVITY_EARTH)
#define SENSORS_MAGFIELD_EARTH_MAX (60.0F)
#define SENSORS_MAGFIELD_EARTH_MIN (30.0F)
#define SENSORS_PRESSURE_SEALEVELHPA (1013.25F)
#define SENSORS_DPS_TO_RADS (0.017453293F)
#define SENSORS_RADS_TO_DPS (57.29577793F)
#define SENSORS_GAUSS_TO_MICROTESLA (100)

typedef enum {
  SENSOR_TYPE_ACCELEROMETER = 1,
  SENSOR_TYPE_MAGNETIC_FIELD = 2,
  SENSOR_TYPE_ORIENTATION = 3,
  SENSOR_TYPE_GYROSCOPE = 4,
  SENSOR_TYPE_LIGHT = 5,
  SENSOR_TYPE_PRESSURE = 6,
  SENSOR_TYPE_PROXIMITY = 8,
  SENSOR_TYPE_GRAVITY = 9,
  SENSOR_TYPE_LINEAR_ACCELERATION = 10,
  SENSOR_TYPE_ROTATION_VECTOR = 11,
  SENSOR_TYPE_RELATIVE_HUMIDITY = 12,
  SENSOR_TYPE_AMBIENT_TEMPERATURE = 13,
  SENSOR_TYPE_OBJECT_TEMPERATURE = 14,
  SENSOR_TYPE_VOLTAGE = 15,
  SENSOR_TYPE_CURRENT = 16,
  SENSOR_TYPE_COLOR = 17
} sensors_type_t;

typedef struct {
  union {
    float v[3];
    struct { float x, y, z; };
    struct { float roll, pitch, heading; };
  };
  int8_t status;
  uint8_t reserved[3];
} sensors_vec_t;

typedef struct {
  union {
    float c[3];
    struct { float r, g, b; };
  };
  uint32_t rgba;
} sensors_color_t;

/** One reading. */
typedef struct {
  int32_t version;
  int32_t sensor_id;
  int32_t type;
  int32_t reserved0;
  int32_t timestamp;
  union {
    float data[4];
    sensors_vec_t acceleration;
    sensors_vec_t magnetic;
    sensors_vec_t orientation;
    sensors_vec_t gyro;
    float temperature;
    float distance;
    float light;
    float pressure;
    float relative_humidity;
    float current;
    float voltage;
    sensors_color_t color;
  };
} sensors_event_t;

/** What a sensor is. */
typedef struct {
  char name[12];
  int32_t version;
  int32_t sensor_id;
  int32_t type;
  float max_value;
  float min_value;
  float resolution;
  int32_t min_delay;
} sensor_t;

class Adafruit_Sensor {
public:
  virtual ~Adafruit_Sensor() {}
  virtual void enableAutoRange(bool) {}
  virtual bool getEvent(sensors_event_t *) = 0;
  virtual void getSensor(sensor_t *) = 0;
  void printSensorDetails() {
    sensor_t s;
    getSensor(&s);
    Serial.println(F("------------------------------------"));
    Serial.print(F("Sensor:       ")); Serial.println(s.name);
    Serial.print(F("Driver Ver:   ")); Serial.println(s.version);
    Serial.print(F("Unique ID:    ")); Serial.println(s.sensor_id);
    Serial.print(F("Min Value:    ")); Serial.println(s.min_value);
    Serial.print(F("Max Value:    ")); Serial.println(s.max_value);
    Serial.print(F("Resolution:   ")); Serial.println(s.resolution);
    Serial.println(F("------------------------------------"));
  }

protected:
  static void describe(sensor_t *s, const char *name, int32_t type, float min, float max, float resolution) {
    memset(s, 0, sizeof(sensor_t));
    strncpy(s->name, name, sizeof(s->name) - 1);
    s->version = 1;
    s->type = type;
    s->min_value = min;
    s->max_value = max;
    s->resolution = resolution;
  }
  static sensors_event_t &blank(sensors_event_t *e, int32_t type) {
    memset(e, 0, sizeof(sensors_event_t));
    e->version = sizeof(sensors_event_t);
    e->type = type;
    e->timestamp = millis();
    return *e;
  }
};
