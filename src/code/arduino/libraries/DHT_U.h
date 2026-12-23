// The DHT sensors, read the way Adafruit's other sensors are. Written for Bredbord, with the names sketches use of
// Adafruit's library of the same name.
#pragma once
#include <Adafruit_Sensor.h>
#include <DHT.h>

class DHT_Unified {
public:
  DHT_Unified(uint8_t pin, uint8_t type, uint8_t count = 6, int32_t temperatureId = -1, int32_t humidityId = -1)
      : dht(pin, type, count), type(type), t(this, temperatureId), h(this, humidityId) {}
  void begin() { dht.begin(); }

  class Temperature : public Adafruit_Sensor {
  public:
    Temperature(DHT_Unified *parent, int32_t id) : parent(parent), id(id) {}
    /** Its reading is in `temperature`: NAN if the sensor didn't answer. */
    bool getEvent(sensors_event_t *event) {
      blank(event, SENSOR_TYPE_AMBIENT_TEMPERATURE).temperature = parent->dht.readTemperature();
      event->sensor_id = id;
      return true;
    }
    void getSensor(sensor_t *s) {
      if (parent->old()) describe(s, parent->name(), SENSOR_TYPE_AMBIENT_TEMPERATURE, 0, 50, 2);
      else describe(s, parent->name(), SENSOR_TYPE_AMBIENT_TEMPERATURE, -40, 125, 0.1f);
      s->sensor_id = id;
      s->min_delay = parent->every();
    }

  private:
    DHT_Unified *parent;
    int32_t id;
  };

  class Humidity : public Adafruit_Sensor {
  public:
    Humidity(DHT_Unified *parent, int32_t id) : parent(parent), id(id) {}
    /** Its reading is in `relative_humidity`: NAN if the sensor didn't answer. */
    bool getEvent(sensors_event_t *event) {
      blank(event, SENSOR_TYPE_RELATIVE_HUMIDITY).relative_humidity = parent->dht.readHumidity();
      event->sensor_id = id;
      return true;
    }
    void getSensor(sensor_t *s) {
      if (parent->old()) describe(s, parent->name(), SENSOR_TYPE_RELATIVE_HUMIDITY, 20, 80, 5);
      else describe(s, parent->name(), SENSOR_TYPE_RELATIVE_HUMIDITY, 0, 100, 0.1f);
      s->sensor_id = id;
      s->min_delay = parent->every();
    }

  private:
    DHT_Unified *parent;
    int32_t id;
  };

  Temperature temperature() { return t; }
  Humidity humidity() { return h; }

private:
  bool old() const { return type == DHT11 || type == DHT12; }
  const char *name() const {
    return type == DHT11 ? "DHT11" : type == DHT12 ? "DHT12" : type == DHT21 ? "DHT21" : "DHT22";
  }
  /** How often it can be asked, microseconds. */
  int32_t every() const { return type == DHT11 ? 1000000L : 2000000L; }

  DHT dht;
  uint8_t type;
  Temperature t;
  Humidity h;
};
