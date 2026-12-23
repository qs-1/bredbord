// A lock with a code: 1234, then #. The arm swings open for three seconds. * starts over.
#include <Keypad.h>
#include <LiquidCrystal_I2C.h>
#include <Servo.h>

const String CODE = "1234";

char keys[4][4] = {
  {'1', '2', '3', 'A'},
  {'4', '5', '6', 'B'},
  {'7', '8', '9', 'C'},
  {'*', '0', '#', 'D'}
};
byte rowPins[] = {2, 3, 4, 5};
byte colPins[] = {6, 7, 8, 9};
Keypad keypad(makeKeymap(keys), rowPins, colPins, 4, 4);
LiquidCrystal_I2C lcd(0x27, 16, 2);
Servo arm;
String typed;

void ask() {
  typed = "";
  lcd.clear();
  lcd.print("Enter the code");
}

void setup() {
  arm.attach(10);
  arm.write(0);
  lcd.init();
  lcd.backlight();
  ask();
}

void loop() {
  char key = keypad.getKey();
  if (!key) return;

  if (key == '*') ask();
  else if (key == '#') {
    lcd.clear();
    if (typed == CODE) {
      lcd.print("Open");
      arm.write(90);
      delay(3000);
      arm.write(0);
    } else {
      lcd.print("Wrong code");
      delay(1500);
    }
    ask();
  } else if (typed.length() < 16) {
    lcd.setCursor(typed.length(), 1);
    lcd.print('*');
    typed += key;
  }
}
