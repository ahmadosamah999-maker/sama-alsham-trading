# ربط MT4 بسما الشام (على لينكس)

برنامج **SamaFeed** يقرأ شموع الذهب وسعره من وسيطك، ويرسلها إلى خادم سما الشام. هو **للقراءة فقط**: لا يحتوي أي أمر تداول (لا OrderSend ولا OrderClose)، فلا يستطيع فتح صفقة أو إغلاقها.

## 1. تحقق من نوع لينكس

افتح الطرفية بالضغط على **Ctrl + Alt + T**، ثم اكتب:

```bash
cat /etc/os-release
```
الطريقة التالية لـ **Ubuntu** و**Debian** حسب [صفحة MetaQuotes الرسمية](https://www.metatrader4.com/en/trading-platform/help/userguide/install_linux).

## 2. تثبيت MT4 بأمر رسمي واحد

هذا السكربت من MetaQuotes نفسها. يثبّت Wine، ثم يحمّل MT4 ويشغّل برنامج تثبيته.

**على Ubuntu:**

```bash
wget https://download.terminal.free/cdn/web/metaquotes.software.corp/mt4/mt4ubuntu.sh ; chmod +x mt4ubuntu.sh ; ./mt4ubuntu.sh
```

**على Debian:**

```bash
wget https://download.terminal.free/cdn/web/metaquotes.software.corp/mt4/mt4debian.sh ; chmod +x mt4debian.sh ; ./mt4debian.sh
```

- عندما تُطلب كلمة السر، اكتب كلمة سر الكمبيوتر. لن تظهر الأحرف أثناء الكتابة، وهذا طبيعي.
- إذا سُئلت عن تثبيت **Mono** أو **Gecko**، فاضغط **Install**.
- أكمل برنامج التثبيت بالضغط على **Next** ثم **Finish**.
- عند فتح MT4 يمكنك فتح حساب تجريبي (Demo) مباشرة.

**مجلد البيانات:** `~/.mt4/drive_c/Program Files/MetaTrader 4`

## 3. وضع البرنامج في MT4

1. في MT4 افتح: **File ← Open Data Folder**.
2. ادخل إلى المجلد **MQL4 ← Experts**.
3. ضع فيه الملف `SamaFeed.mq4` من المستودع (المجلد `mql4`).
4. في MT4 افتح **Navigator** (اضغط Ctrl+N)، ثم اضغط بالزر الأيمن على **Expert Advisors** واختر **Refresh**.

## 4. السماح بالاتصال بالخادم

1. افتح **Tools ← Options ← Expert Advisors**.
2. فعّل **Allow WebRequest for listed URL**.
3. أضف هذا الرابط بالضبط:

   ```
   https://webcgpwpesoqsngnnwwa.supabase.co
   ```
4. لا تفعّل أي خيار يسمح بالتداول الآلي، فالبرنامج لا يحتاجه.

## 5. تشغيله

1. افتح رسم **الذهب** (XAUUSD، أو GOLD حسب وسيطك). يكفي أي فريم.
2. اسحب **SamaFeed** من Navigator إلى الرسم.
3. في تبويب **Inputs** ضع قيمة **ApiKey**: المفتاح الذي أعطيتك إياه في المحادثة.
4. اضغط OK. ستظهر في تبويب **Experts** عبارة:
   `SamaFeed started on XAUUSD. Read-only`

في أول تشغيل يرسل البرنامج آخر 3000 شمعة من كل فريم، ويستغرق ذلك دقيقة تقريباً. بعدها يرسل كل شمعة لحظة إغلاقها، ويرسل السعر كل 15 ثانية.

## 6. التأكد

- في الموقع يظهر أعلى الصفحة: **"متصل بوسيطك · XAUUSD"**.
- في البوت أرسل `/price`، فيظهر سعر وسيطك نفسه.

## مشاكل شائعة

| الرسالة في تبويب Experts      | الحل                                                        |
| ----------------------------- | ----------------------------------------------------------- |
| `allow the server address...` | أكمل الخطوة 4، ثم أعد تشغيل البرنامج على الرسم              |
| `server refused (401)`        | المفتاح ApiKey غير صحيح                                     |
| `...not on a UTC boundary`    | فرق ساعة وسيطك عن UTC ليس ساعات كاملة. أرسل لي صورة الرسالة |
| `...clock`                    | ساعة الكمبيوتر غير مضبوطة. فعّل ضبط الوقت التلقائي في لينكس  |

**عند توقف الأسعار:** يتوقف التحليل، وتصلك رسالة تقول السبب. منذ الإصدار 4.6 يميّز SamaFeed بين ثلاث حالات:

- **«🔴 MT4 مفتوح لكنه غير متصل بسيرفر الوسيط»:** أعد الاتصال من مؤشر الاتصال أسفل يمين MT4.
- **«⚪ MT4 متصل لكن لا تصل أسعار جديدة»:** الذهب متوقف عند الوسيط، أو الرسم ليس رسم الذهب.
- **«🔴 MT4 لا يرسل شيئاً»:** MT4 مغلق، أو SamaFeed ليس على الرسم، أو زر AutoTrading مطفأ.

وعند العودة تصلك رسالة «🟢 MT4 متصل من جديد».

**الإعداد الآمن على حساب حقيقي:**

- زر **AutoTrading** أخضر، لأن MT4 لا يشغّل SamaFeed بانتظام وهو مطفأ.
- **Allow live trading** بلا علامة في خصائص SamaFeed، ولا يوضع أي برنامج آخر على الرسوم.

**حفظ المفتاح:**

- احفظ إعدادات SamaFeed بزر **Save** في ملف `sama.set`، واحفظ الرسم قالباً باسم `default`.
- أغلق MT4 دائماً من **File** ثم **Exit**.

## تحديث SamaFeed (الإصدار 4.6: يقول لماذا توقفت الأسعار)

1. افتح الطرفية بـ **Ctrl + Alt + T**، والصق هذا الأمر، ثم اضغط Enter:

   ```
   wget -O ~/SamaFeed.mq4 https://raw.githubusercontent.com/ahmadosamah999-maker/sama-alsham-trading/main/mql4/SamaFeed.mq4 && find ~/.mt4 -type d -path '*MQL4/Experts' -exec cp ~/SamaFeed.mq4 {} \; -print
   ```

2. في MT4 اضغط **F4** لفتح MetaEditor، ثم افتح **SamaFeed.mq4**، واضغط **F7**. يجب أن يظهر `0 errors`.
3. ارجع إلى MT4. انقر بالزر الأيمن على رسم الذهب، واختر **Expert Advisors** ثم **Remove**.
4. أعد وضع SamaFeed على الرسم: انقر بالزر الأيمن عليه في Navigator واختر **Attach to a chart**.
5. في **Inputs** اضغط **Load** واختر `sama.set`. في **Common** اترك **Allow live trading** بلا علامة. ثم اضغط OK، وتأكد أن زر **AutoTrading** أخضر.
6. في تبويب **Experts** يجب ألا تظهر رسالة «not found». إذا ظهرت لزوج ما، فوسيطك يسمّيه باسم آخر: أرسل لي صورتها.
