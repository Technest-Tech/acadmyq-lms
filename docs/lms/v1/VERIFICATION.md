# التحقق وإعادة إنتاج نتائج المراجعة

## شروط التشغيل

شغّل الأوامر من جذر المستودع. المراجعة السابقة استخدمت PHP وPest من `apps/api/vendor/bin`، وNode مع pnpm وتبعيات `apps/web/node_modules`، وPostgreSQL 15 محلياً، وFFmpeg وffprobe ومتصفح Chrome. كانت الأدوات متوفرة على جهاز أحمد. نفّذ `php -m` للتحقق من pdo_pgsql. راجع `apps/api/phpunit.xml` و`apps/api/tests/TestCase.php` و`apps/api/database/bootstrap/roles_and_databases.sql`. لا تستخدم SQLite لاختبار سياسات PostgreSQL. لا تطبع محتوى ملفات البيئة أو مفاتيح الخدمات في السجل.

تستخدم اختبارات الخلفية RefreshDatabase ويمكنها مسح قاعدة الاختبارات. استخدم قاعدة مؤقتة منفصلة وتحقق من الاتصال والدور قبل أي اختبارات، حتى إن كان اسم القاعدة مناسباً. مثال محلي اختياري لـmacOS عند توفر أدوات Homebrew، شغّله داخل جلسة طرفية مستقلة. لا يحتاج Docker. استعمل منفذاً ومجلداً مختلفين لأي تشغيل متزامن.

```sh
(
  set -eu
  cd apps/api
  export PATH="/opt/homebrew/opt/postgresql@15/bin:$PATH"
  PGROOT="$(mktemp -d /tmp/aq-lms-check.XXXXXX)"
  export PGHOST="$PGROOT" PGPORT=55486
  export APP_ENV=testing DB_CONNECTION=pgsql DB_HOST="$PGHOST" DB_PORT="$PGPORT"
  export DB_DATABASE=academiq_test DB_USERNAME=academiq_app DB_URL='' DATABASE_URL=''
  export LMS_MEDIA_DISK=local MAIL_MAILER=array CACHE_STORE=array QUEUE_CONNECTION=sync SESSION_DRIVER=array
  test ! -e bootstrap/cache/config.php
  initdb -D "$PGROOT/db" -A trust -E UTF8 --locale=C >/dev/null
  pg_ctl -D "$PGROOT/db" -l "$PGROOT/pglog" -o "-h '' -k $PGROOT -p $PGPORT" start
  trap 'pg_ctl -D "$PGROOT/db" stop -m fast' EXIT
  psql -d postgres -v ON_ERROR_STOP=1 -f database/bootstrap/roles_and_databases.sql
  php -r '
    require "vendor/autoload.php";
    $app = require "bootstrap/app.php";
    $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
    $c = $app["db"]->connection();
    $r = $c->selectOne("select current_database() as db, current_user as usr, inet_server_addr() is null as local_socket, rolsuper, rolbypassrls from pg_roles where rolname=current_user");
    if (!$app->environment("testing") || $c->getConfig("host") !== getenv("PGHOST")
        || (string)$c->getConfig("port") !== getenv("PGPORT")
        || $r->db !== "academiq_test" || $r->usr !== "academiq_app"
        || !$r->local_socket || $r->rolsuper || $r->rolbypassrls) exit(1);
    echo "Isolated testing database verified", PHP_EOL;
  '
  vendor/bin/pest tests/Feature/Lms --colors=never
  vendor/bin/pest tests/Feature/Modules tests/Feature/AcademyBilling tests/Feature/Gating tests/Feature/Marketing --colors=never
  printf 'Temporary directory for cleanup after shutdown: %s\n' "$PGROOT"
)
```

يوقف المثال قاعدة البيانات عند الخروج. نظّف مجلد الاختبار الذي أنشأته فقط بعد التأكد من إيقافها. إن كانت إعدادات المشروع المحلّية تخالف المسار أو ظهرت إعدادات مخزنة مؤقتاً، لا تستبدلها في مشروع العميل. استخدم نسخة عمل اختبارية معزولة. لا تعطّل RLS لتشغيل الاختبارات. عند فحص أول مهمة يمكن تضييق أمر Pest إلى ملف الاختبار الجديد وحده في الجولة الأولى ثم إعادة المجموعات كاملة.

```sh
(cd apps/web && node_modules/.bin/vitest run lms learn middleware.test tenant-site.test money.test app-shell.test admin/clients)
(cd apps/web && node_modules/.bin/tsc --noEmit --incremental false)
(cd apps/web && node_modules/.bin/next build)
```

إذا كان خادم Next التطويري يعمل، افصل نسخة البناء لتجنب تضارب مجلد .next. قد تتطلب الخطوط اتصالاً. قبل تسجيل النتائج افصل تحذيرات البناء عن الأخطاء، وسجّل اختبارات لم تنفذ. لا تجعل عدداً قديماً شرط نجاح بعد إضافة اختبارات جديدة.

## النتائج المحفوظة عند التسليم

| النطاق | النتيجة | تنبيه |
|---|---|---|
| API LMS | 166 ناجحاً، 1372 تحققاً، 17 ملفاً | TranscodeMediaTest الأصلي يستبدل المحوّل والطابور ببدائل |
| API Modules وAcademyBilling وGating وMarketing | 110 ناجحة، 700 تحقق | تشمل خصائص غير خاصة بالـLMS |
| واجهة محددة بالفلاتر أعلاه | 202 ناجحة، 17 ملفاً | ظهرت رسائل scrollTo في بيئة الاختبار |
| فحص الأنواع والبناء | نجحا، كما نجح البناء بالإعداد المحلي المعتاد بعد الاختبار | تحذيرات lint والجذر والبيانات الوصفية |
| المجموع | 478 اختباراً ناجحاً | لا يشمل الفحوص الإضافية أدناه ولا يعادل اختباراً كاملاً للإنتاج |

## وصف الفحوص الإضافية

هذه تجارب منفصلة مؤقتة. لا تبحث عن ملفاتها القديمة في المستودع ولا تعدّل النتيجة التاريخية بعد الإصلاح.

### R2 وR3 — سقف الباقة ونشر كورس مدفوع بلا طريق شراء

- استعن بتهيئة `tests/Feature/Lms/LmsOversightTest.php` لإنشاء جهة `client_type=LMS` ذات اشتراك نشط وخطة `LMS_BASIC` صريحة. إنشاء الجهة وحده لم يكن كافياً في التجربة الأولى. أنشئ حساب مالك ومشرف اختبار منفصلين.
- كمشرف اختبار استخدم `POST /api/admin/lms/academies/{id}/limits` بالمحتوى التالي ثم تحقق أن الاستحقاق المحسوب يرى العددين. لا تستخدم بيانات حقيقية.

```json
{"limits":{"maxCourses":1,"maxLearners":1}}
```

- كصاحب الجهة أنشئ كورسين مختلفين. في الفحص الأصلي كان `price_minor=50000` و`checkout_enabled=true` و`code_enabled=false`، ولا وسيلة نشطة. لكل كورس قسم ودرس نصي. ارسل `POST /api/courses/{id}/publish` بالحالة PUBLISHED. كانت الاستجابتان 200. بعد إسقاط جلسة الموظف ظهر الكورسان في `GET /api/learn/courses` مع `sells_online=false` و`code_enabled=false`.
- باستخدام X-Academy للنطاق التجريبي سجّل بريدين مختلفين عبر `POST /api/learn/auth/register`. كانت الاستجابتان 201. عند تحويل الملاحظة لاختبارات دائمة افصل مشكلة القنوات عن العدد، حتى لا ينجح اختبار الحد بالصدفة بسبب رفض النشر لعدم وجود وسيلة دفع.

### R4 وR5 — التشغيل الفعلي

- استخدم بيئة اختبارات ببيانات مؤقتة وتخزين خاص محلي و`LMS_TRANSCODE=true` وطابور sync. أنشئ فيديو اختبار ثماني ثوانٍ بصوت وصورة 1280×720. يمكن استعمال مولدات FFmpeg المحلية `testsrc2` و`sine` لتوليد مادة لا تخص عميلاً.
- نفّذ بصفة المالك `POST /api/courses/media/upload-url`، ثم PUT للملف إلى الرابط المستلم، ثم `POST /api/courses/media/{id}/uploaded`، ثم استعلم حتى READY. في الفحص الأصلي أنتج FFmpeg درجتين 640×360 و1280×720. حجم المصدر 1,163,233 بايت، وحجم HLS النهائي 2,421,912 بايت. لا تستخدم النسبة لتسعير الفيديوهات الفعلية.
- أضف درس VIDEO_UPLOAD مع `media_asset_id` و`is_preview=true`. انشر الكورس وجرب معاينة الزائر من صفحة التفاصيل. قبل الإصلاح عاد `GET /api/learn/lessons/{id}/playback` بحالة 401 وظهرت عبارة «Sign in to continue.» بدلاً من الفيديو. بحساب طالب مسجل غير ملتحق عادت 200. بعد الالتحاق المجاني ظهرت «متابعة» ثم اشتغل HLS وظهر الإكمال بعد تحديث الصفحة.
- راجع القوائم ومقاطع الفيديو مع روابط صحيحة محدودة الأجل. لا تسجل الرابط الموقّع نفسه في التوثيق. نجاح الملف القصير محلياً لا يثبت الطابور غير المتزامن أو CORS للمخزن أو اتصالاً بطيئاً. اختبر أيضاً الفيديو الطويل والعودة بعد انقضاء مدة الانتظار.

### البيع اليدوي عبر الموقع الحقيقي

استخدم `tests/Feature/Lms/CourseOrdersTest.php` مرجعاً للبيانات. داخل بيئة مؤقتة مستقلة جهّز كورساً بسعر 75000 وحدة صغرى ودرس نصي ووسيلة INSTAPAY اختبارية فقط. لا ترسل أموالاً ولا بريد عملاء. يحتاج اختبار المتصفح بيانات تبقى طوال الطلبات، لذا تجنب إعادة تهيئة نفس القاعدة بمجموعة RefreshDatabase أثناء الجولة.

1. شغّل التطبيقين محلياً بإعدادات API وFRONTEND_URL والنطاقات المتوافقة. افتح `/learn/{academy}/c/{slug}` على متصفح بعرض 390. زر الشراء ثم إنشاء الحساب يجب أن يعيدا الطالب لوجهته.
2. في جولة بيع جديدة اقبل الشروط وأنشئ الطلب، ثم ارفع إيصالاً صناعياً بلا بيانات حقيقية. في المراجعة عاد إنشاء الطلب 201 ورفع الإيصال 201، ثم ظهر UNDER_REVIEW.
3. استخدم جلسة موظف اختبار منفصلة. الموافقة السابقة تمت من `POST /api/courses/orders/{id}/approve` وعادت 200 ثم شاهد الطالب محتوى الدرس النصي. في الجولة التالية اختبر الموافقة من شاشة المدرب أيضاً. راجع رفض إيصال وتصحيحه واختبار A06 بالكامل.
4. تحقق من إغلاق الجلسات وحذف ملفات التجربة التي أنشأتها فقط عند الانتهاء. لا تجرّب تعديل سجلات عملاء حقيقيين.

مرجع شروط القبول كاملة في [التقرير](../14-V1-READINESS-AR.md). حدّث [السجل](PROGRESS.md) بنتائجك الجديدة.
