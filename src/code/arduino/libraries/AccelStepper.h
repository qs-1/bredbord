// Stepper motors that speed up and slow down by themselves, without holding the sketch up. Written for Bredbord,
// with the functions sketches use of Mike McCauley's library of the same name. Call run() as often as you can: it
// takes a step when one is due. The time to the next step follows from the speed the last one was taken at.
#pragma once
#include <Arduino.h>

class AccelStepper {
 public:
  typedef enum {
    FUNCTION = 0,
    DRIVER = 1,
    FULL2WIRE = 2,
    FULL3WIRE = 3,
    FULL4WIRE = 4,
    HALF3WIRE = 6,
    HALF4WIRE = 8
  } MotorInterfaceType;

  AccelStepper(uint8_t interface = FULL4WIRE, uint8_t pin1 = 2, uint8_t pin2 = 3, uint8_t pin3 = 4, uint8_t pin4 = 5,
               bool enable = true)
      : _interface(interface), _pin{pin1, pin2, pin3, pin4} {
    if (enable) enableOutputs();
  }
  AccelStepper(void (*forward)(), void (*backward)()) : _interface(FUNCTION), _forward(forward), _backward(backward) {}

  void moveTo(long absolute) {
    if (_target == absolute) return;
    _target = absolute;
    plan();
  }
  void move(long relative) { moveTo(_position + relative); }
  long distanceToGo() { return _target - _position; }
  long targetPosition() { return _target; }
  long currentPosition() { return _position; }
  void setCurrentPosition(long position) {
    _target = _position = position;
    _speed = 0;
    _interval = 0;
  }

  void setMaxSpeed(float speed) {
    if (speed < 0) speed = -speed;
    if (_maxSpeed == speed) return;
    _maxSpeed = speed;
    plan();
  }
  float maxSpeed() { return _maxSpeed; }
  void setAcceleration(float acceleration) {
    if (acceleration < 0) acceleration = -acceleration;
    if (acceleration == 0 || acceleration == _acceleration) return;
    _acceleration = acceleration;
    plan();
  }
  float acceleration() { return _acceleration; }
  void setSpeed(float speed) {
    speed = constrain(speed, -_maxSpeed, _maxSpeed);
    if (speed == _speed) return;
    _interval = speed == 0 ? 0 : (unsigned long)fabs(1000000.0 / speed);
    _forwards = speed > 0;
    _speed = speed;
  }
  float speed() { return _speed; }

  // Takes a step if one is due at the speed set, and says whether it did.
  bool runSpeed() {
    if (!_interval) return false;
    unsigned long now = micros();
    if (now - _last < _interval) return false;
    _position += _forwards ? 1 : -1;
    step(_position);
    _last = now;
    return true;
  }
  // The same on the way to the target, speeding up and slowing down; true till it's there and still.
  bool run() {
    if (runSpeed()) plan();
    return _speed != 0 || distanceToGo() != 0;
  }
  bool runSpeedToPosition() {
    if (_target == _position) return false;
    _forwards = _target > _position;
    return runSpeed();
  }
  void runToPosition() {
    while (run()) yield();
  }
  void runToNewPosition(long position) {
    moveTo(position);
    runToPosition();
  }
  void stop() {
    if (_speed == 0) return;
    long steps = (long)(_speed * _speed / (2 * _acceleration)) + 1;
    move(_speed > 0 ? steps : -steps);
  }
  bool isRunning() { return !(_speed == 0 && _target == _position); }

  virtual void disableOutputs() {
    if (!_interface) return;
    set(0);
    if (_enable != 0xff) {
      pinMode(_enable, OUTPUT);
      digitalWrite(_enable, LOW ^ _enableInverted);
    }
  }
  virtual void enableOutputs() {
    for (uint8_t i = 0; i < pins(); i++) pinMode(_pin[i], OUTPUT);
    if (_interface && _enable != 0xff) {
      pinMode(_enable, OUTPUT);
      digitalWrite(_enable, HIGH ^ _enableInverted);
    }
  }
  void setMinPulseWidth(unsigned int width) { _pulse = width; }
  void setEnablePin(uint8_t pin = 0xff) {
    _enable = pin;
    if (pin == 0xff) return;
    pinMode(pin, OUTPUT);
    digitalWrite(pin, HIGH ^ _enableInverted);
  }
  void setPinsInverted(bool direction = false, bool step = false, bool enable = false) {
    _inverted[0] = step;
    _inverted[1] = direction;
    _enableInverted = enable;
  }
  void setPinsInverted(bool pin1, bool pin2, bool pin3, bool pin4, bool enable) {
    _inverted[0] = pin1;
    _inverted[1] = pin2;
    _inverted[2] = pin3;
    _inverted[3] = pin4;
    _enableInverted = enable;
  }

 protected:
  bool _forwards = false;

  virtual void step(long position) {
    static const uint8_t full4[] PROGMEM = {0b0101, 0b0110, 0b1010, 0b1001};
    static const uint8_t half4[] PROGMEM = {0b0001, 0b0101, 0b0100, 0b0110, 0b0010, 0b1010, 0b1000, 0b1001};
    static const uint8_t full3[] PROGMEM = {0b100, 0b001, 0b010};
    static const uint8_t half3[] PROGMEM = {0b100, 0b101, 0b001, 0b011, 0b010, 0b110};
    static const uint8_t full2[] PROGMEM = {0b10, 0b11, 0b01, 0b00};
    switch (_interface) {
      case FUNCTION:
        if (_forwards) _forward();
        else _backward();
        break;
      case DRIVER:
        set(_forwards ? 0b10 : 0b00);
        set(_forwards ? 0b11 : 0b01);
        delayMicroseconds(_pulse);
        set(_forwards ? 0b10 : 0b00);
        break;
      case FULL2WIRE: set(pgm_read_byte(full2 + (position & 3))); break;
      case FULL3WIRE: set(pgm_read_byte(full3 + around(position, 3))); break;
      case HALF3WIRE: set(pgm_read_byte(half3 + around(position, 6))); break;
      case FULL4WIRE: set(pgm_read_byte(full4 + (position & 3))); break;
      case HALF4WIRE: set(pgm_read_byte(half4 + (position & 7))); break;
    }
  }

 private:
  uint8_t _interface;
  uint8_t _pin[4] = {0, 0, 0, 0};
  bool _inverted[4] = {false, false, false, false};
  uint8_t _enable = 0xff;
  bool _enableInverted = false;
  void (*_forward)() = nullptr;
  void (*_backward)() = nullptr;
  long _position = 0;
  long _target = 0;
  float _speed = 0;
  float _maxSpeed = 1;
  float _acceleration = 1;
  unsigned long _interval = 0;
  unsigned long _last = 0;
  unsigned int _pulse = 1;

  uint8_t pins() {
    return _interface == HALF4WIRE || _interface == FULL4WIRE   ? 4
           : _interface == FULL3WIRE || _interface == HALF3WIRE ? 3
           : _interface == FUNCTION                             ? 0
                                                                : 2;
  }
  static uint8_t around(long position, uint8_t n) {
    long left = position % n;
    return left < 0 ? left + n : left;
  }
  void set(uint8_t mask) {
    for (uint8_t i = 0; i < pins(); i++) digitalWrite(_pin[i], ((mask >> i) & 1) ^ _inverted[i]);
  }

  // Works out the speed of the next step: v² grows by twice the acceleration with every step on the way up, and
  // falls by as much from where there are only as many steps left as it takes to stop.
  void plan() {
    long left = distanceToGo();
    float squared = _speed * _speed;
    long stopping = (long)(squared / (2 * _acceleration));
    if (left == 0 && stopping <= 1) {
      _interval = 0;
      _speed = 0;
      return;
    }
    // The first step comes as soon as something pushed from standing would have gone one step, near enough.
    float first = 1.4793 * sqrt(_acceleration / 2);
    if (_speed == 0) {
      _forwards = left > 0;
      _speed = first < _maxSpeed ? first : _maxSpeed;
    } else {
      bool towards = (left > 0) == _forwards && left != 0;
      bool braking = !towards || stopping >= labs(left);
      squared += (braking ? -2 : 2) * _acceleration;
      float next = squared > first * first ? sqrt(squared) : first;
      if (next > _maxSpeed) next = _maxSpeed;
      if (braking && next <= first && !towards) _forwards = left > 0;
      _speed = next;
    }
    _interval = (unsigned long)(1000000.0 / _speed);
    if (!_forwards) _speed = -_speed;
  }
};
