# النصوص العربية الجديدة، للمراجعة

لقطة يوم ٢٢ ديسمبر ٢٠٢٦. كل نص عربي أُضيف أو تغيّر على هذا الفرع: 16 رسالة بريد، و830 نصاً في الواجهة، ثم 191 نصاً و4 رسائل مع الخصائص الأربع (أول قسم). النصوص المنقولة كما هي من شاشة قديمة (170) ليست هنا.

الملف للقراءة فقط. التصحيح يُكتب في `apps/web/messages/ar.json` (ومقابله في `en.json`)، والرسائل في `apps/api/app/Support/Lms/LmsMailCopy.php`، ثم يُحذف هذا الملف. النص بين قوسين معقوفين مثل `{count}`، أو بعد نقطتين مثل `:site`، متغير يملؤه النظام.

**سؤال واحد قبل القراءة** — الواجهة تخلط بين «دورة» (الأغلب) و«كورس» (نحو ٤٤ نصاً، منها زر الشراء وصفحات الطلب). أيهما نعتمد؟

## جديد: الخصائص الأربع V1-10 (191 نصاً و4 رسائل)

### الرسائل (4)

| الرسالة | العنوان | النص | الزر | القناة |
|---|---|---|---|---|
| `order_free` | «:item» مفتوح لك | **الكورس مفتوح لك الآن** غطّى الكوبون سعر «:item» كاملاً، فلا يلزمك تحويل أي مبلغ. تجده ضمن «دوراتي» وتستطيع البدء من الآن. | ابدأ المشاهدة | بريد وواتساب |
| `account_ready` | حسابك في :site جاهز — اختر كلمة المرور | **أهلاً :name** فُتح لك حساب في :site بالبريد :email. اختر كلمة مرورك من الرابط بالأسفل ثم ادخل بها. / الرابط صالح لمدة :days أيام ويُستخدم مرة واحدة. إن انتهت مدته فاطلب رابطاً جديداً من «نسيت كلمة المرور» في صفحة الدخول. | اختر كلمة المرور | بريد وواتساب |
| `course_opened` | فُتح لك محتوى جديد في :site | **أهلاً :name** أُضيف إلى «دوراتي» في حسابك ما هو مكتوب بالأسفل، وتستطيع البدء من الآن بنفس بريدك وكلمة مرورك. | افتح دوراتي | بريد وواتساب |
| `owner_order_free` | تسجيل بكوبون :order — :item | **سجّل متعلم بكوبون يغطي السعر كاملاً** فُتح «:item» لـ:buyer مباشرة لأن الكوبون غطّى السعر كاملاً. لا يوجد مبلغ تنتظره ولا إيصال تراجعه. | افتح الطلبات | بريد |

### موقع الطالب (20)

| النص | المفتاح |
|---|---|
| خرج حسابك من هذا الجهاز لأنه مفتوح على أجهزة أكثر من العدد المسموح به في هذا الموقع. سجّل الدخول لتكمل من هنا، ويخرج أقدم جهاز بدلاً منه. | `learn.errors.signedOutDeviceLimit` |
| أعادت الأكاديمية ضبط أجهزة حسابك، فخرج من كل الأجهزة. سجّل الدخول لتكمل. | `learn.errors.signedOutByTrainer` |
| هذا الكوبون غير صحيح أو لم يعد يعمل. راجع الحروف والأرقام واكتبه كما وصلك. | `learn.errors.couponInvalid` |
| انتهت مدة هذا الكوبون. | `learn.errors.couponExpired` |
| هذا الكوبون لكورس آخر. | `learn.errors.couponOtherCourse` |
| استخدمت هذا الكوبون من قبل، وهو يعمل مرة واحدة لكل طالب. | `learn.errors.couponAlreadyUsed` |
| اكتمل عدد مرات استخدام هذا الكوبون. | `learn.errors.couponUsedUp` |
| لديك طلب مفتوح لهذا الكورس برقم {number}. ألغِه أولًا ثم اطلب من جديد بالكوبون. | `learn.errors.couponOrderOpen` |
| كوبون الخصم | `learn.coupon.label` |
| تطبيق | `learn.coupon.apply` |
| إزالة | `learn.coupon.remove` |
| السعر قبل الكوبون | `learn.coupon.priceBefore` |
| الخصم | `learn.coupon.discount` |
| الكوبون يغطي السعر كله: لا يوجد مبلغ لتحويله، والكورس يُفتح لك فورًا. | `learn.coupon.nothingToPay` |
| فتح الكورس | `learn.coupon.open` |
| السعر قبل الخصم | `learn.catalog.priceBefore` |
| اختر كلمة مرورك | `learn.reset.firstTitle` |
| حسابك جاهز. اختر كلمة مرور تدخل بها إلى دوراتك. | `learn.reset.firstSubtitle` |
| كلمة مرورك جاهزة | `learn.reset.firstDoneTitle` |
| سجّل الدخول ببريدك وكلمة المرور التي اخترتها. | `learn.reset.firstDoneBody` |

### الاستوديو: الكوبونات (54)

| النص | المفتاح |
|---|---|
| كوبون جديد | `studio.coupons.create` |
| كود يكتبه المتعلّم عند الشراء فينخفض السعر. | `studio.coupons.subtitle` |
| حالة الكوبون | `studio.coupons.tabs` |
| تعمل الآن | `studio.coupons.tab.valid` |
| لا تعمل | `studio.coupons.tab.over` |
| يعمل | `studio.coupons.state.active` |
| موقوف | `studio.coupons.state.inactive` |
| انتهت مدته | `studio.coupons.state.expired` |
| اكتمل استخدامه | `studio.coupons.state.used` |
| البحث في الكوبونات | `studio.coupons.search` |
| الكوبون أو الدورة | `studio.coupons.searchPlaceholder` |
| الكوبون | `studio.coupons.column.code` |
| الخصم | `studio.coupons.column.off` |
| الدورة | `studio.coupons.column.course` |
| مرات الاستخدام | `studio.coupons.column.uses` |
| الحالة | `studio.coupons.column.state` |
| إجراءات | `studio.coupons.column.actions` |
| كل الدورات | `studio.coupons.allCourses` |
| يعمل حتى | `studio.coupons.until` |
| بلا تاريخ انتهاء | `studio.coupons.noEnd` |
| {used}، بلا حد | `studio.coupons.openUses` |
| {used} من {limit} | `studio.coupons.usedOf` |
| نسخ الكوبون {code} | `studio.coupons.copy` |
| خيارات الكوبون {code} | `studio.coupons.options` |
| تعديل | `studio.coupons.edit` |
| إيقاف | `studio.coupons.switchOff` |
| تشغيل | `studio.coupons.switchOn` |
| حذف | `studio.coupons.delete` |
| تعذّر تحميل الكوبونات. | `studio.coupons.failed` |
| لا كوبونات بعد | `studio.coupons.empty` |
| قدّم خصمًا لحملة أو لمتابعيك: نسبة أو مبلغ، على دورة واحدة أو على كل دوراتك. | `studio.coupons.emptyHint` |
| لا كوبونات بهذه الحالة | `studio.coupons.emptyTab` |
| حذف هذا الكوبون؟ | `studio.coupons.confirmDelete` |
| يُحذف نهائيًا ولا يعمل بعدها. الطلبات التي استخدمته يبقى سعرها كما هو. | `studio.coupons.deleteBody` |
| تعديل الكوبون {code} | `studio.coupons.editTitle` |
| الكوبون | `studio.coupons.form.code` |
| حروف وأرقام بلا مسافات، من 3 إلى 40. لا يتغير بعد إنشائه. | `studio.coupons.form.codeHint` |
| نوع الخصم | `studio.coupons.form.kind` |
| نسبة | `studio.coupons.form.percent` |
| مبلغ | `studio.coupons.form.amount` |
| نسبة الخصم (%) | `studio.coupons.form.percentValue` |
| من 1 إلى 100. مع 100 تُفتح الدورة فورًا بلا دفع. | `studio.coupons.form.percentHint` |
| مبلغ الخصم ({currency}) | `studio.coupons.form.amountValue` |
| إذا كان أكبر من سعر الدورة فُتحت فورًا بلا دفع. | `studio.coupons.form.amountHint` |
| يعمل على | `studio.coupons.form.course` |
| للدورات المدفوعة، لا للكتب. | `studio.coupons.form.courseHint` |
| آخر يوم (اختياري) | `studio.coupons.form.ends` |
| يعمل حتى نهاية هذا اليوم. | `studio.coupons.form.endsHint` |
| أقصى عدد مرات استخدام (اختياري) | `studio.coupons.form.maxUses` |
| اتركه فارغًا ليعمل بلا حد. | `studio.coupons.form.maxUsesHint` |
| يستخدمه كل متعلّم مرة واحدة. الطلب الملغى لا يُحسب. | `studio.coupons.form.once` |
| التعديل للطلبات القادمة. الطلبات السابقة يبقى سعرها كما هو. | `studio.coupons.form.ordersStay` |
| إنشاء | `studio.coupons.form.submit` |
| حفظ | `studio.coupons.form.save` |

### الاستوديو: المتعلّمون والاستيراد (61)

| النص | المفتاح |
|---|---|
| الكتب | `courses.learners.column.books` |
| الدروس المكتملة | `courses.learners.column.lessonsDone` |
| كل الدروس | `courses.learners.column.lessonsTotal` |
| تاريخ التسجيل | `courses.learners.column.joined` |
| أجهزته | `studio.learners.devices.title` |
| حسابه غير مفتوح على أي جهاز الآن. | `studio.learners.devices.none` |
| المسموح: {limit} | `studio.learners.devices.limit` |
| جهاز غير معروف | `studio.learners.devices.unnamed` |
| دخل منه في {date} | `studio.learners.devices.signedIn` |
| آخر استخدام {date} | `studio.learners.devices.lastUsed` |
| إخراجه من كل الأجهزة | `studio.learners.devices.reset` |
| خرج حسابه من كل الأجهزة. يدخل من جديد ببريده وكلمة مروره. | `studio.learners.devices.done` |
| إن لم يستطع الدخول، أرسل له رابطاً يختار منه كلمة مروره. | `studio.learners.inviteHint` |
| إرسال الرابط | `studio.learners.inviteAction` |
| أُرسل الرابط إلى <email></email>، وهو صالح لمدة 7 أيام. | `studio.learners.inviteSent` |
| إضافة متعلّم | `studio.learners.add.title` |
| فتح دورات لـ{name} | `studio.learners.add.giveTitle` |
| يدخل به إلى موقعك. | `studio.learners.add.emailHint` |
| الهاتف (اختياري) | `studio.learners.add.phone` |
| الدورات التي تُفتح له | `studio.learners.add.courses` |
| لا دورات عندك بعد. أضف المتعلّم الآن وافتح له الدورات لاحقاً. | `studio.learners.add.noCourses` |
| مسودة، تظهر له بعد نشرها | `studio.learners.add.draft` |
| تصله رسالة فيها رابط يختار منه كلمة مروره. الإضافة بيدك لا تُسجَّل طلباً ولا مبلغاً في المبيعات. | `studio.learners.add.note` |
| تُفتح له فوراً وتصله رسالة بها. لا يُسجَّل طلب ولا مبلغ في المبيعات. | `studio.learners.add.giveNote` |
| إضافة | `studio.learners.add.submit` |
| فتح الدورات | `studio.learners.add.giveSubmit` |
| أُضيف المتعلّم، وفي الطريق إلى <email></email> رابط يختار منه كلمة مروره. | `studio.learners.add.created` |
| لصاحب <email></email> حساب في موقعك من قبل، ففُتحت له الدورات على حسابه نفسه. | `studio.learners.add.opened` |
| فُتحت الدورات لصاحب <email></email>. | `studio.learners.add.given` |
| لصاحب <email></email> حساب في موقعك من قبل، ولم يتغيّر فيه شيء. | `studio.learners.add.unchanged` |
| استيراد من Excel | `studio.learners.import.open` |
| استيراد متعلّمين من Excel | `studio.learners.import.title` |
| اختر ملف Excel أو CSV | `studio.learners.import.format` |
| عمود للاسم وعمود للبريد، وعمود للهاتف إن وُجد. لن يُضاف أحد قبل أن تراجع القائمة. | `studio.learners.import.formatHint` |
| نموذج فارغ | `studio.learners.import.template` |
| اختيار ملف | `studio.learners.import.choose` |
| ملف آخر | `studio.learners.import.another` |
| جارٍ قراءة الملف… | `studio.learners.import.reading` |
| صفوف الملف | `studio.learners.import.rows` |
| الصف {line} | `studio.learners.import.line` |
| نفس بريد الصف {line} | `studio.learners.import.sameAs` |
| تُفتح له الدورات التي تختارها | `studio.learners.import.existingHint` |
| الكل | `studio.learners.import.state.all` |
| جديد | `studio.learners.import.state.new` |
| له حساب | `studio.learners.import.state.existing` |
| مكرر | `studio.learners.import.state.duplicate` |
| خطأ | `studio.learners.import.state.error` |
| تصل كل متعلّم جديد رسالة فيها رابط يختار منه كلمة مروره. الصفوف المكررة والخطأ لا تُضاف. | `studio.learners.import.note` |
| المقاعد الباقية في خطتك: {left}. | `studio.learners.import.seats` |
| الدورات التي تُفتح لهم | `studio.learners.import.courses` |
| {count, plural, one {إضافة متعلّم واحد} two {إضافة متعلّمَين} few {إضافة # متعلّمين} many {إضافة # متعلّمًا} other {إضافة # متعلّم}} | `studio.learners.import.submit` |
| فتح الدورات | `studio.learners.import.submitCourses` |
| جارٍ الإضافة… | `studio.learners.import.saving` |
| انتهى الاستيراد | `studio.learners.import.doneTitle` |
| {count, plural, =0 {لم يُضَف متعلّم جديد.} one {أُضيف متعلّم واحد.} two {أُضيف متعلّمان.} few {أُضيف # متعلّمين.} many {أُضيف # متعلّمًا.} other {أُضيف # متعلّم.}} | `studio.learners.import.created` |
| {count, plural, one {فُتحت الدورات لمتعلّم واحد له حساب من قبل.} two {فُتحت الدورات لمتعلّمَين لهما حساب من قبل.} few {فُتحت الدورات لـ# متعلّمين لهم حساب من قبل.} many {فُتحت الدورات لـ# متعلّمًا لهم حساب من قبل.} other {فُتحت الدورات لـ# متعلّم لهم حساب من قبل.}} | `studio.learners.import.opened` |
| {count, plural, one {متعلّم واحد له حساب ولم يتغيّر عنده شيء.} two {متعلّمان لهما حساب ولم يتغيّر عندهما شيء.} few {# متعلّمين لهم حساب ولم يتغيّر عندهم شيء.} many {# متعلّمًا لهم حساب ولم يتغيّر عندهم شيء.} other {# متعلّم لهم حساب ولم يتغيّر عندهم شيء.}} | `studio.learners.import.unchanged` |
| {count, plural, one {صف واحد تغيّر منذ المعاينة ولم يُضَف.} two {صفان تغيّرا منذ المعاينة ولم يُضافا.} few {# صفوف تغيّرت منذ المعاينة ولم تُضَف.} many {# صفًا تغيّرت منذ المعاينة ولم تُضَف.} other {# صف تغيّرت منذ المعاينة ولم تُضَف.}} | `studio.learners.import.skipped` |
| رسائل اختيار كلمة المرور في طريقها إليهم. قد يستغرق وصولها دقائق إن كانت القائمة طويلة. | `studio.learners.import.doneHint` |
| تم | `studio.learners.import.close` |
| فتح دورة له | `studio.learners.giveAction` |

### الاستوديو: الأجهزة والفيديو (17)

| النص | المفتاح |
|---|---|
| الأجهزة والفيديو | `studio.watch.title` |
| من كم جهاز يفتح المتعلّم حسابه، واسمه فوق الفيديو. | `studio.watch.subtitle` |
| أجهزة كل متعلّم | `studio.watch.devices` |
| عدد الأجهزة المسموح به | `studio.watch.devicesLabel` |
| عند الدخول من جهاز زائد يخرج أقدم جهاز، وتظهر عليه رسالة بالسبب. الدخول مرة أخرى من المتصفح نفسه لا يُحسب جهازاً جديداً. | `studio.watch.devicesHint` |
| بلا حد | `studio.watch.noLimit` |
| {count, plural, one {جهاز واحد} two {جهازان} few {# أجهزة} many {# جهازاً} other {# جهاز}} | `studio.watch.count` |
| {count, plural, one {متعلّم واحد مفتوح حسابه الآن على أجهزة أكثر من ذلك. عند الحفظ يخرج من أقدمها.} two {متعلّمان مفتوح حساباهما الآن على أجهزة أكثر من ذلك. عند الحفظ يخرجان من أقدمها.} few {# متعلّمين مفتوحة حساباتهم الآن على أجهزة أكثر من ذلك. عند الحفظ يخرجون من أقدمها.} many {# متعلّماً مفتوحة حساباتهم الآن على أجهزة أكثر من ذلك. عند الحفظ يخرجون من أقدمها.} other {# متعلّم مفتوحة حساباتهم الآن على أجهزة أكثر من ذلك. عند الحفظ يخرجون من أقدمها.}} | `studio.watch.over` |
| حفظ العدد | `studio.watch.save` |
| حُفظ العدد. | `studio.watch.saved` |
| اسم المتعلّم على الفيديو | `studio.watch.name` |
| اعرض اسم المتعلّم فوق الفيديو | `studio.watch.nameSwitch` |
| اسمه ورقم هاتفه، أو بريده إن لم يكتب رقماً، بخط شفاف يغيّر مكانه كل فترة ولا يعطّل المشغّل. | `studio.watch.nameHint` |
| إن انتشر تسجيل للشاشة عرفت من حساب مَن خرج. الاسم لا يمنع التسجيل نفسه. | `studio.watch.nameWhy` |
| يظهر في دروس الفيديو لمن فُتحت له الدورة. لا يظهر في المعاينة المجانية ولا في الدروس الصوتية. | `studio.watch.nameWhere` |
| لم يُحفظ التغيير. تأكد من اتصالك وحاول مرة أخرى. | `studio.watch.saveFailed` |
| تعذّر تحميل الإعداد. حاول مرة أخرى. | `studio.watch.loadFailed` |

### الباقي: الدورات والكتب والطلبات والقائمة وسجل العمليات (39)

| النص | المفتاح |
|---|---|
| كوبون خصم | `clients.deleted.action.course_coupon_delete` |
| إضافة متعلم | `adminLms.action.learner_add` |
| استيراد متعلمين | `adminLms.action.learner_import` |
| إرسال رابط كلمة المرور لمتعلم | `adminLms.action.learner_invite` |
| إخراج متعلم من كل أجهزته | `adminLms.action.learner_reset_devices` |
| تغيير إعداد الأجهزة والاسم على الفيديو | `adminLms.action.course_watch_settings` |
| إنشاء كوبون خصم | `adminLms.action.course_coupon_create` |
| تعديل كوبون خصم | `adminLms.action.course_coupon_update` |
| حذف كوبون خصم | `adminLms.action.course_coupon_delete` |
| لديك كوبون بهذا الاسم من قبل. اختر اسمًا آخر. | `courses.alerts.couponCodeTaken` |
| السعر قبل الكوبون | `courses.sales.col.listPrice` |
| الخصم | `courses.sales.col.discount` |
| الكوبون | `courses.sales.col.coupon` |
| الاسم ناقص | `courses.intake.reason.name_missing` |
| البريد ناقص | `courses.intake.reason.email_missing` |
| البريد غير صحيح | `courses.intake.reason.email_invalid` |
| رقم الهاتف غير صحيح | `courses.intake.reason.phone_invalid` |
| النص أطول من المسموح | `courses.intake.reason.too_long` |
| هذا المتعلّم محظور، ألغِ حظره أولاً | `courses.intake.reason.blocked` |
| المتعلّمون الجدد {needed} والمقاعد الباقية في خطتك {left}، فلم يُضَف أحد. قلّل القائمة أو ارفع حد خطتك. | `courses.intake.error.full` |
| انتهت خطتك. جدّدها لتضيف متعلّمين. | `courses.intake.error.lapsed` |
| أُرسل رابط قبل لحظات. انتظر دقيقة ثم أعد المحاولة. | `courses.intake.error.justSent` |
| إحدى الدورات التي اخترتها لم تعد موجودة. أغلق النافذة وافتحها من جديد. | `courses.intake.error.courseGone` |
| تعذّرت قراءة الملف. احفظه من Excel بصيغة xlsx أو CSV ثم اختره مرة أخرى. | `courses.intake.error.unreadable` |
| لا توجد أسماء في هذا الملف. | `courses.intake.error.empty` |
| لم نجد عموداً فيه بريد المتعلّمين. البريد مطلوب لأن الدخول به. | `courses.intake.error.noEmail` |
| الملف أكبر من المسموح. استورد {max} متعلّم على الأكثر في المرة الواحدة. | `courses.intake.error.tooLong` |
| كوبونات الدورات | `permissions.groups.course_coupon` |
| إدارة كوبونات الخصم | `permissions.items.course_coupon_manage.label` |
| إنشاء كوبونات الخصم على الدورات وتعديلها وإيقافها | `permissions.items.course_coupon_manage.desc` |
| السعر قبل الخصم ({currency}) | `studio.courses.price.beforeLabel` |
| يظهر مشطوبًا بجانب السعر في موقعك. | `studio.courses.price.beforeHint` |
| لن يظهر في موقعك، لأنه ليس أعلى من السعر الحالي. | `studio.courses.price.beforeTooLow` |
| الأجهزة والفيديو | `studio.nav.lmsWatch` |
| كوبونات الخصم | `studio.nav.lmsCoupons` |
| السعر قبل الكوبون | `studio.review.listPrice` |
| كوبون الخصم | `studio.review.coupon` |
| {code}، خصم {amount} | `studio.review.couponOff` |
| عند إضافة متعلّم أو فتح دورة له بيدك: رابط اختيار كلمة المرور أو رابط دوراته. | `studio.whatsapp.list.opened` |

## الرسائل (16)

الرسائل المعلّمة «بريد وواتساب» تصل على واتساب أيضاً، بالكلمات نفسها، لمن شغّلها من المدربين.

| الرسالة | العنوان | النص | الزر | القناة |
|---|---|---|---|---|
| `welcome` | أهلاً بك في :site | **أهلاً :name** حسابك في :site جاهز. ادخل بالبريد وكلمة المرور اللذين اخترتهما، وكل ما تشتريه أو تلتحق به تجده في «دوراتي». | تصفّح الدورات | بريد |
| `order_placed` | طلبك :order — حوّل المبلغ ثم ارفع الإيصال | **طلبك مسجّل ولم يُدفع بعد** حوّل المبلغ إلى الحساب بالأسفل، ثم ارفع صورة الإيصال من صفحة الطلب. لا يُخصم أي مبلغ تلقائياً. | افتح الطلب وارفع الإيصال | بريد وواتساب |
| `receipt_received` | استلمنا إيصال الطلب :order | **إيصالك قيد المراجعة** استلمنا إيصال التحويل. نراجعه ونفتح لك ما اشتريته فور تأكيده، وتصلك رسالة بالنتيجة. / لا تحوّل المبلغ مرة أخرى. | تابع الطلب | بريد |
| `order_approved` | تم تأكيد الدفع — «:item» مفتوح لك | **الكورس مفتوح لك الآن** أكّدنا وصول المبلغ للطلب :order. «:item» صار ضمن «دوراتي» وتستطيع البدء من الآن. | ابدأ المشاهدة | بريد وواتساب |
| `product_approved` | تم تأكيد الدفع — «:item» جاهز للتحميل | **ملفك جاهز للتحميل** أكّدنا وصول المبلغ للطلب :order. تستطيع تحميل «:item» من حسابك في أي وقت. | افتح الملف | بريد وواتساب |
| `order_rejected` | لم نتمكن من تأكيد دفع الطلب :order | **لم نتمكن من تأكيد الدفع** راجعنا إيصال الطلب :order ولم نستطع تأكيده. السبب مكتوب بالأسفل. / طلبك ما زال قائماً: صحّح ما يلزم وارفع إيصالاً آخر من صفحة الطلب. | افتح الطلب | بريد وواتساب |
| `order_refunded` | تم استرجاع مبلغ الطلب :order | **تم استرجاع المبلغ** سُجّل استرجاع مبلغ الطلب :order عن «:item». | افتح الطلب | بريد وواتساب |
| `password_reset` | إعادة تعيين كلمة المرور — :site | **اختر كلمة مرور جديدة** طُلبت إعادة تعيين كلمة المرور لحسابك في :site. الرابط صالح لمدة :minutes دقيقة ويُستخدم مرة واحدة. / إن لم تطلب ذلك فتجاهل هذه الرسالة، وكلمة مرورك تبقى كما هي. | اختر كلمة مرور جديدة | بريد |
| `certificate` | شهادتك في «:item» جاهزة | **مبروك يا :name** أتممت كل دروس «:item»، وشهادتك جاهزة للتحميل أو الطباعة. | افتح الشهادة | بريد |
| `owner_order_placed` | طلب جديد :order — :item | **وصلك طلب جديد** سجّل :buyer طلباً ولم يرفع الإيصال بعد. لا يلزمك شيء الآن: تصلك رسالة عند رفع الإيصال. | افتح الطلبات | بريد |
| `owner_receipt_uploaded` | إيصال ينتظر مراجعتك — الطلب :order | **إيصال ينتظر مراجعتك** رفع :buyer إيصال التحويل. تأكد من وصول المبلغ إلى حسابك، ثم اقبل الطلب ليُفتح له ما اشتراه، أو ارفضه مع ذكر السبب. | راجع الإيصال | بريد |
| `owner_booking` | طلب حجز جديد من :buyer | **وصلك طلب حجز** ملأ زائر نموذج الحجز في موقعك وينتظر ردّك. | افتح طلبات الحجز | بريد |
| `owner_trial_ending` | تجربتك تنتهي خلال :days | **تجربتك تقترب من نهايتها** بعد انتهاء التجربة يبقى موقعك مفتوحاً لمن اشترى منك ويتوقف البيع والتسجيل الجديد، ولا يُحذف شيء من محتواك. / للاستمرار دون توقف فعّل خطتك قبل هذا التاريخ. | افتح الخطة | بريد |
| `owner_plan_ending` | فترتك المدفوعة تنتهي خلال :days | **فترتك المدفوعة تقترب من نهايتها** جدّد قبل هذا التاريخ ليستمر البيع في موقعك دون توقف. التجديد يُضاف إلى ما بقي من فترتك ولا يضيع منه شيء. | افتح الخطة | بريد |
| `owner_trial_ended` | انتهت تجربتك في Acadmyq | **انتهت فترة التجربة** موقعك ما زال مفتوحاً لمن اشترى منك، وتوقف البيع والتسجيل الجديد. كل محتواك وطلابك وطلباتك محفوظة كما هي. / فعّل خطتك ليعود كل شيء كما كان. | افتح الخطة | بريد |
| `owner_plan_ended` | انتهت فترتك المدفوعة في Acadmyq | **انتهت فترتك المدفوعة ولم تُجدَّد** جدّد اشتراكك ليستمر موقعك في البيع. كل محتواك وطلابك وطلباتك محفوظة كما هي. | افتح الخطة | بريد |

## موقع الطالب (166)

يقرؤه كل من يفتح موقع مدرب. ابدأ به بعد الرسائل.

| النص | المفتاح |
|---|---|
| الموقع لا يستقبل تسجيلات أو طلبات جديدة حالياً. ما لديك من كورسات يعمل كما هو. للاستفسار تواصل مع الأكاديمية. | `learn.errors.siteLapsed` |
| تعذّر الاتصال. تأكّد من الإنترنت وحاول مرة أخرى. | `learn.errors.network` |
| محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى. | `learn.errors.tooMany` |
| سجّل الدخول أولاً ثم أعد المحاولة. | `learn.errors.signInRequired` |
| لهذا البريد حساب هنا بالفعل. سجّل الدخول به، وإذا نسيت كلمة المرور فاطلب استعادتها. | `learn.errors.emailTaken` |
| هذا الحساب موقوف. تواصل مع الأكاديمية لإعادة تفعيله. | `learn.errors.accountBlocked` |
| هذا الرابط انتهت صلاحيته أو استُخدم من قبل. اطلب رابطاً جديداً. | `learn.errors.resetLinkInvalid` |
| هذا الرمز غير صحيح. راجع الحروف والأرقام واكتبه كما وصلك. | `learn.errors.codeInvalid` |
| هذا الرمز موقوف. اطلب رمزاً جديداً ممن أعطاك إياه. | `learn.errors.codeInactive` |
| انتهت صلاحية هذا الرمز. اطلب رمزاً جديداً ممن أعطاك إياه. | `learn.errors.codeExpired` |
| استُخدم هذا الرمز بعدد المرات المسموح به. اطلب رمزاً آخر ممن أعطاك إياه. | `learn.errors.codeUsedUp` |
| هذا الرمز لا يفتح أي دورة الآن. تواصل مع الأكاديمية أو اشترِ الدورة من صفحتها. | `learn.errors.codeNoCourses` |
| هذه الدورة غير موجودة على الموقع. افتح صفحة الدورات واختر غيرها. | `learn.errors.courseNotFound` |
| هذا الدرس لم يعد متاحاً. حدّث الصفحة واختر درساً آخر. | `learn.errors.lessonNotFound` |
| هذا الكتاب غير موجود على الموقع. افتح صفحة الكتب واختر غيره. | `learn.errors.itemNotFound` |
| هذا الكتاب ليس مجانياً. افتح صفحته لشرائه. | `learn.errors.itemNotFree` |
| لا يوجد ملف للتنزيل في هذا الكتاب بعد. تواصل مع الأكاديمية لمعرفة موعد إتاحته. | `learn.errors.itemNotReady` |
| لم نجد هذا الطلب في حسابك. افتح «طلباتي» لترى كل طلباتك. | `learn.errors.orderNotFound` |
| هذه الدورة مجانية ولا تحتاج دفعاً. افتح صفحتها وسجّل فيها مباشرة. | `learn.errors.courseIsFree` |
| هذه الدورة ليست مجانية. اشترِها أو استخدم رمز وصول. | `learn.errors.courseNotFree` |
| أُوقف وصولك إلى هذه الدورة. تواصل مع الأكاديمية لإعادته. | `learn.errors.accessRevoked` |
| أُوقف وصولك إلى هذا الكتاب. تواصل مع الأكاديمية لإعادته. | `learn.errors.bookAccessRevoked` |
| هذه الدورة ليست ضمن دوراتك. افتح صفحتها لتحصل عليها. | `learn.errors.notEnrolled` |
| هذا الكورس لديك بالفعل. افتحه من «دوراتي». | `learn.errors.alreadyEnrolled` |
| هذا الكتاب لديك بالفعل. ستجده في «مكتبتي». | `learn.errors.alreadyOwned` |
| هذا الكتاب غير معروض للبيع حالياً. تواصل معنا وسنساعدك. | `learn.errors.itemNotOnSale` |
| هذا الكتاب مجاني ولا يحتاج دفعاً. افتح صفحته واحصل عليه مباشرة. | `learn.errors.itemIsFree` |
| لا توجد وسيلة دفع متاحة على الموقع الآن. تواصل مع الأكاديمية لإتمام الشراء. | `learn.errors.noPaymentMethod` |
| وسيلة الدفع هذه لم تعد متاحة. اختر وسيلة أخرى. | `learn.errors.paymentMethodUnavailable` |
| إيصالك قيد المراجعة، ولا يمكن تغيير وسيلة الدفع الآن. انتظر نتيجة المراجعة. | `learn.errors.orderUnderReview` |
| هذا الطلب مغلق ولا يقبل تعديلاً. للشراء من جديد أنشئ طلباً جديداً من صفحة الكورس أو الكتاب. | `learn.errors.orderClosed` |
| لا يمكن إلغاء هذا الطلب في حالته الحالية. حدّث الصفحة لترى آخر حالة له. | `learn.errors.orderNotCancellable` |
| حجم الملف أكبر من {max} ميجابايت. التقط لقطة شاشة للإيصال أو صغّر الصورة ثم ارفعها. | `learn.errors.receiptTooLarge` |
| نوع الملف غير مقبول. ارفع صورة (JPG أو PNG أو WEBP أو HEIC) أو ملف PDF. | `learn.errors.receiptWrongType` |
| اختر صورة الإيصال أو ملف PDF أولاً، ثم اضغط «إرسال الإيصال». | `learn.errors.receiptMissing` |
| استنفدت كل محاولات هذا الاختبار. تواصل مع الأكاديمية إذا احتجت محاولة أخرى. | `learn.errors.quizAttemptsUsed` |
| حدّث المدرّب هذا الاختبار أثناء إجابتك، ولم تُحسب هذه المحاولة. يُفتح لك الآن من جديد بالأسئلة الجديدة. | `learn.errors.quizChanged` |
| {lessons, plural, one {درس واحد} two {درسان} few {# دروس} many {# درسًا} other {# درس}} في {courses, plural, one {دورة واحدة} two {دورتين} few {# دورات} many {# دورة} other {# دورة}}، تشاهدها في أي وقت. | `learn.new.heroLine` |
| ،  | `learn.new.listComma` |
| المدرّب | `learn.new.trainer` |
| لم نتمكن من تحميل هذا الجزء | `learn.new.loadFailed` |
| تأكّد من الاتصال بالإنترنت ثم حاول مرة أخرى. | `learn.new.loadFailedHint` |
| من يقدّم هذه الدورة | `learn.new.teacher` |
| يُفتح بعد الحصول على الدورة | `learn.new.locked` |
| سجّل الدخول لإتمام الشراء | `learn.new.checkout.signIn` |
| العودة إلى الكورس | `learn.new.checkout.backToCourse` |
| العودة إلى الكتاب | `learn.new.checkout.backToBook` |
| ما تشتريه | `learn.new.checkout.summary` |
| يُسجَّل الطلب باسم | `learn.new.checkout.buyer` |
| ما الذي يحدث بعد ذلك | `learn.new.checkout.next` |
| ارفع إيصال التحويل، ويُفتح لك تنزيل الكتاب بعد تأكيده. | `learn.new.checkout.step3Book` |
| سجّل الدخول لرؤية طلباتك | `learn.new.orders.signIn` |
| كل ما اشتريته، وحالة كل طلب. | `learn.new.orders.subtitle` |
| عند شرائك دورة أو كتاباً سيظهر الطلب هنا بإيصاله وحالته. | `learn.new.orders.emptyHint` |
| تفاصيل الطلب | `learn.new.orders.summary` |
| اختر ملفاً آخر | `learn.new.orders.chooseAnother` |
| سجّل الدخول لرؤية دوراتك وكتبك | `learn.new.library.signIn` |
| أكمل من حيث توقفت | `learn.new.library.continue` |
| الدرس التالي: {title} | `learn.new.library.next` |
| بقية دوراتك | `learn.new.library.others` |
| ليس لديك دورات أو كتب بعد | `learn.new.library.empty` |
| كل ما تنضم إليه أو تشتريه سيظهر هنا. | `learn.new.library.emptyHint` |
| الرمز {code} | `learn.new.library.code` |
| {count, plural, one {فُتحت دورة جديدة على هذا الرمز.} two {فُتحت دورتان جديدتان على هذا الرمز.} few {فُتحت # دورات جديدة على هذا الرمز.} other {فُتحت # دورة جديدة على هذا الرمز.}} | `learn.new.library.codeReady` |
| {count, plural, one {دورة على هذا الرمز لم تُفتح بعد.} two {دورتان على هذا الرمز لم تُفتحا بعد.} few {# دورات على هذا الرمز لم تُفتح بعد.} other {# دورة على هذا الرمز لم تُفتح بعد.}} عند فتحها يظهر هنا زر لإضافتها. | `learn.new.library.codeWaiting` |
| أضفها إلى دوراتي | `learn.new.library.codeAdd` |
| لم نتمكن من تحميل كتبك | `learn.new.library.booksFailed` |
| شهادة «{title}» | `learn.new.library.certificateOf` |
| آخر طلباتك | `learn.new.library.lastOrders` |
| لقد نجحت في هذا الاختبار. | `learn.new.quiz.passed` |
| {count, plural, one {بقيت لك محاولة واحدة} two {بقيت لك محاولتان} few {بقيت لك # محاولات} other {بقيت لك # محاولة}} | `learn.new.quiz.attemptsLeft` |
| لا توجد محاولات متبقية | `learn.new.quiz.noAttempts` |
| يمكنك اختيار أكثر من إجابة. | `learn.new.quiz.pickSeveral` |
| عن هذا الدرس | `learn.new.player.description` |
| هذا الدرس معاينة مجانية. بقية الدروس تُفتح بعد الحصول على الدورة. | `learn.new.player.previewOnly` |
| دروس هذه الدورة تُفتح بعد الحصول عليها. | `learn.new.player.noPreview` |
| درس مغلق | `learn.new.player.lockedLesson` |
| لديك هذه الدورة؟ سجّل الدخول | `learn.new.player.haveCourse` |
| وضع علامة مكتمل: {title} | `learn.new.player.tick` |
| إزالة علامة مكتمل: {title} | `learn.new.player.untick` |
| لديك هذا الكتاب؟ سجّل الدخول | `learn.new.book.haveIt` |
| يُفتح بعد إضافة الكتاب إلى مكتبتك | `learn.new.book.lockedFree` |
| لم نتمكن من معرفة ما إذا كان هذا الكتاب في مكتبتك. | `learn.new.book.accessFailed` |
| نتواصل معك على الرقم الذي كتبته. | `learn.new.booking.two` |
| تواصل مع {name} مباشرة. | `learn.new.contact.hint` |
| الموقع لا يستقبل تسجيلات أو طلبات جديدة حالياً. لديك كورسات هنا؟ سجّل الدخول وتابع التعلّم. | `learn.lapsed.banner` |
| التسجيل غير متاح حاليًا. تواصل مع الأكاديمية لمعرفة موعد فتحه. | `learn.auth.registrationFull` |
| لديك وصول بالفعل لما يفتحه هذا الرمز، لذلك لم يُستخدم: | `learn.redeem.alreadyEnrolled` |
| استخدمت هذا الرمز من قبل، ولا يفتح لك شيئاً جديداً الآن. إذا توقف وصولك إلى دورة فتواصل مع الأكاديمية. | `learn.redeem.alreadyUsed` |
| {count, plural, one {توجد دورة أخرى على هذا الرمز لم تُفتح بعد.} two {توجد دورتان أخريان على هذا الرمز لم تُفتحا بعد.} few {توجد # دورات أخرى على هذا الرمز لم تُفتح بعد.} other {توجد # دورة أخرى على هذا الرمز لم تُفتح بعد.}} أدخل الرمز نفسه مرة أخرى عند فتحها، ولن يُحسب استخدامًا جديدًا. | `learn.redeem.pending` |
| الدورة التي يفتحها هذا الرمز غير متاحة حاليًا. لم يُستخدم رمزك. جرّبه مرة أخرى لاحقًا. | `learn.redeem.notOpenYet` |
| غير متاح للشراء حالياً | `learn.catalog.notOnSale` |
| لا توجد دورات متاحة الآن | `learn.catalog.emptyTitle` |
| ستظهر الدورات هنا عند توفّرها. | `learn.catalog.emptyHint` |
| دورة واحدة متاحة الآن. افتحها لترى محتواها وطريقة الاشتراك. | `learn.catalog.subtitleOne` |
| مدة الوصول حسب شروط الموقع | `learn.course.includesAccess` |
| ادفع عبر {methods}، ارفع الإيصال، ونفتح لك الكورس. | `learn.course.buyHint` |
| ادفع بالطريقة الموضحة عند الشراء، ارفع الإيصال، ونفتح لك الكورس. | `learn.course.buyHintPlain` |
| أرسل إيصالاً جديداً | `learn.course.fixOrder` |
| لم نتمكن من تأكيد إيصالك. افتح الطلب لمعرفة السبب وأرسل إيصالاً جديداً. | `learn.course.orderRejectedHint` |
| هذا الدرس لم يعد معاينة مجانية. | `learn.player.previewEnded` |
| الاختبار يُفتح بعد الانضمام إلى الدورة. | `learn.player.previewQuiz` |
| هذا الدرس غير متاح حاليًا. | `learn.player.unavailable` |
| محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى. | `learn.player.tooMany` |
| هذا الفيديو غير متاح حاليًا. إذا استمر ذلك، تواصل مع الأكاديمية. | `learn.player.failed` |
| افتح صفحة الدورة | `learn.player.openCoursePage` |
| تصفّح الدورات الأونلاين التي تقدّمها {name} وابدأ التعلّم. | `learn.meta.description` |
| المدرّبون | `learn.defaults.instructors.heading` |
| طلبك رقم {number} ينتظر إيصالاً جديداً. | `learn.checkout.resumeRejected` |
| الكتاب | `learn.orders.book` |
| بيانات التحويل غير معروضة حالياً. اطلبها من الأكاديمية، ثم ارفع الإيصال هنا. | `learn.orders.noMethod` |
| الموقع لا يستقبل مدفوعات جديدة حالياً. إذا كنت حوّلت المبلغ بالفعل، ارفع الإيصال هنا وسيُراجَع. | `learn.orders.siteLapsed` |
| لقطة شاشة أو صورة للإيصال (JPG أو PNG أو WEBP أو HEIC) أو ملف PDF، بحد أقصى {max} ميجابايت. | `learn.orders.fileHint` |
| لديك طلب أحدث لنفس الشراء برقم {number}. أكمل الدفع من هناك. | `learn.orders.replaced` |
| هذا الشراء مدفوع بالفعل في الطلب رقم {number}. لا تحوّل المبلغ مرة أخرى. | `learn.orders.alreadyPaid` |
| افتح الطلب {number} | `learn.orders.openOther` |
| افتح الكورس | `learn.orders.openCourse` |
| افتح الكتاب | `learn.orders.openBook` |
| افتح صفحة الكورس | `learn.orders.backToCourse` |
| افتح صفحة الكتاب | `learn.orders.backToBook` |
| اطلب من جديد | `learn.orders.orderAgain` |
| تواصل مع الأكاديمية | `learn.orders.contact` |
| تحديث الحالة | `learn.orders.refresh` |
| سبب الرفض من الأكاديمية | `learn.orders.rejectionLabel` |
| ملاحظة الأكاديمية | `learn.orders.refundLabel` |
| أرسلت إيصالاً خاطئاً؟ ارفع إيصالاً آخر | `learn.orders.otherReceipt` |
| ارفع إيصالاً صحيحاً | `learn.orders.uploadAgainTitle` |
| بعد الإلغاء لا يُراجَع هذا الطلب. يمكنك إنشاء طلب جديد متى أردت. | `learn.orders.cancelWarn` |
| إيصالك قيد المراجعة. إذا كنت حوّلت المبلغ فلا تلغِ الطلب وانتظر النتيجة. | `learn.orders.cancelWarnReview` |
| نعم، ألغِ الطلب | `learn.orders.cancelYes` |
| آخر التحديثات | `learn.orders.noticesTitle` |
| استلمنا إيصال الطلب {number}، وهو قيد المراجعة. | `learn.orders.notice.RECEIPT_RECEIVED` |
| قُبل الدفع في الطلب {number} وفُتح لك «{item}». | `learn.orders.notice.ORDER_APPROVED` |
| لم تتمكن الأكاديمية من تأكيد الدفع في الطلب {number}. افتح الطلب لترى السبب وترفع إيصالاً صحيحاً. | `learn.orders.notice.ORDER_REJECTED` |
| تم استرداد الطلب {number}. | `learn.orders.notice.ORDER_REFUNDED` |
| يوجد تحديث على الطلب {number}. | `learn.orders.notice.other` |
| حوّل المبلغ وارفع الإيصال | `learn.orders.hint.AWAITING_PAYMENT` |
| تراجعه الأكاديمية الآن | `learn.orders.hint.UNDER_REVIEW` |
| ارفع إيصالاً صحيحاً | `learn.orders.hint.REJECTED` |
| الخطوة التالية عليك: التحويل ثم رفع الإيصال. | `learn.orders.who.AWAITING_PAYMENT` |
| لا تحوّل أي مبلغ جديد قبل أن تتواصل مع الأكاديمية. | `learn.orders.who.AWAITING_NO_ACCOUNT` |
| الخطوة التالية عليك: التواصل مع الأكاديمية. | `learn.orders.who.PAID_NO_ACCESS` |
| الخطوة التالية على الأكاديمية: مراجعة إيصالك. لا يلزمك شيء الآن. | `learn.orders.who.UNDER_REVIEW` |
| الخطوة التالية عليك: رفع إيصال صحيح. | `learn.orders.who.REJECTED` |
| لا يلزمك شيء آخر في هذا الطلب. | `learn.orders.who.PAID` |
| انتهى هذا الطلب ولا يُنتظر فيه شيء. | `learn.orders.who.CANCELLED` |
| انتهى هذا الطلب ولا يُنتظر فيه شيء. | `learn.orders.who.REFUNDED` |
| أُغلق مع الطلب | `learn.orders.receiptStatus.CLOSED` |
| حوّل المبلغ ثم ارفع الإيصال | `learn.orders.headline.AWAITING_PAYMENT` |
| طلبك مسجّل ولم يُدفع بعد | `learn.orders.headline.AWAITING_NO_ACCOUNT` |
| لديك طلب أحدث لنفس الشراء | `learn.orders.headline.REPLACED` |
| هذا الشراء مدفوع بالفعل | `learn.orders.headline.ALREADY_PAID` |
| إيصالك قيد المراجعة | `learn.orders.headline.UNDER_REVIEW` |
| تم تأكيد الدفع والكورس مفتوح لك | `learn.orders.headline.PAID` |
| تم تأكيد الدفع والكتاب جاهز للتنزيل | `learn.orders.headline.PAID_BOOK` |
| تم تأكيد الدفع، لكن الوصول موقوف حالياً | `learn.orders.headline.PAID_NO_ACCESS` |
| طلبك مسجّل ولم يُدفع بعد. حوّل المبلغ إلى الحساب بالأسفل، ثم ارفع صورة الإيصال هنا. لا يُخصم أي مبلغ تلقائياً. | `learn.orders.explain.AWAITING_PAYMENT` |
| حساب التحويل غير معروض الآن. إذا كنت حوّلت المبلغ بالفعل فارفع الإيصال بالأسفل وسيُراجَع. | `learn.orders.explain.AWAITING_NO_ACCOUNT` |
| استلمنا إيصالك. تراجعه الأكاديمية، عادةً خلال ساعات قليلة. إذا قُبل يُفتح لك ما اشتريته، وفي الحالتين يظهر لك إشعار في «طلباتي». لا تحوّل المبلغ مرة أخرى. | `learn.orders.explain.UNDER_REVIEW` |
| أكّدت الأكاديمية وصول المبلغ. الكورس الآن ضمن «دوراتي». | `learn.orders.explain.PAID` |
| أكّدت الأكاديمية وصول المبلغ. الكتاب الآن ضمن «مكتبتي». | `learn.orders.explain.PAID_BOOK` |
| أكّدت الأكاديمية وصول المبلغ، ثم أوقفت وصولك بعد ذلك. تواصل معها لمعرفة السبب. | `learn.orders.explain.PAID_NO_ACCESS` |
| لم تؤكّد الأكاديمية هذه الدفعة، والسبب مكتوب هنا. ارفع إيصالاً صحيحاً بالأسفل على الطلب نفسه وسيُراجَع من جديد. | `learn.orders.explain.REJECTED` |
| هذا الطلب ملغى ولن يُراجَع. إذا كنت حوّلت مبلغاً من أجله فتواصل مع الأكاديمية. للشراء من جديد أنشئ طلباً جديداً. | `learn.orders.explain.CANCELLED` |
| أعادت الأكاديمية المبلغ وأُغلق الوصول. إذا لم يصلك المبلغ فتواصل مع الأكاديمية. | `learn.orders.explain.REFUNDED` |
| أعادت الأكاديمية المبلغ، وما زال وصولك مفتوحاً. إذا لم يصلك المبلغ فتواصل مع الأكاديمية. | `learn.orders.explain.REFUNDED_KEPT` |

## الاستوديو: النظرة العامة (32)

| النص | المفتاح |
|---|---|
| مرحبًا | `studio.overview.greetingPlain` |
| لا تملك صلاحية عرض هذه الصفحة. | `studio.overview.noAccess` |
| 7 أيام | `studio.overview.sales.days7` |
| 30 يومًا | `studio.overview.sales.days30` |
| {count, plural, =0 {لا طلبات مدفوعة} one {طلب مدفوع واحد} two {طلبان مدفوعان} few {# طلبات مدفوعة} many {# طلبًا مدفوعًا} other {# طلب مدفوع}} | `studio.overview.sales.paidOrders` |
| {days, plural, =7 {لا مبيعات في آخر 7 أيام} other {لا مبيعات في آخر 30 يومًا}} | `studio.overview.sales.emptyTitle` |
| عند تأكيد أول طلب مدفوع يظهر هنا رسم المبيعات اليومية. | `studio.overview.sales.emptyHint` |
| مبيعات بعملات أخرى، غير مضافة إلى الإجمالي: | `studio.overview.sales.otherCurrencies` |
| رسم المبيعات اليومية | `studio.overview.sales.chartLabel` |
| استخدم سهمي اليمين واليسار للتنقل بين الأيام. | `studio.overview.sales.chartHint` |
| المبيعات لكل يوم | `studio.overview.sales.tableCaption` |
| تعذّر تحميل المبيعات. | `studio.overview.sales.failed` |
| {count, plural, one {إيصال واحد بانتظار المراجعة} two {إيصالان بانتظار المراجعة} few {# إيصالات بانتظار المراجعة} many {# إيصالًا بانتظار المراجعة} other {# إيصال بانتظار المراجعة}} | `studio.overview.review.count` |
| لا إيصالات بانتظار المراجعة | `studio.overview.review.emptyTitle` |
| عندما يرفع مشترٍ إيصال تحويل يظهر هنا لتراجعه. | `studio.overview.review.emptyHint` |
| مشترٍ بلا اسم | `studio.overview.review.unknownBuyer` |
| مراجعة طلب {name} رقم {number} | `studio.overview.review.open` |
| أداء الدورات | `studio.overview.courses.title` |
| {days, plural, =7 {آخر 7 أيام} other {آخر 30 يومًا}} | `studio.overview.courses.period` |
| {count, plural, one {عملية بيع واحدة} two {عمليتا بيع} few {# عمليات بيع} many {# عملية بيع} other {# عملية بيع}} | `studio.overview.courses.sold` |
| لا مبيعات في هذه الفترة | `studio.overview.courses.emptyTitle` |
| عند أول عملية بيع تظهر هنا مبيعات كل دورة. | `studio.overview.courses.emptyHint` |
| تعذّر تحميل أداء الدورات. | `studio.overview.courses.failed` |
| دوراتك | `studio.overview.catalogue.title` |
| {count, plural, =0 {لا متعلّمين بعد} one {متعلّم واحد} two {متعلّمان} few {# متعلّمين} many {# متعلّمًا} other {# متعلّم}} | `studio.overview.catalogue.learners` |
| لا دورات بعد | `studio.overview.catalogue.emptyTitle` |
| أنشئ أول دورة من صفحة الدورات. | `studio.overview.catalogue.emptyHint` |
| تعذّر تحميل الدورات. حدّث الصفحة وحاول مرة أخرى. | `studio.overview.catalogue.failed` |
| رابط موقعك | `studio.overview.site.title` |
| {count, plural, one {دورة واحدة منشورة على موقعك} two {دورتان منشورتان على موقعك} few {# دورات منشورة على موقعك} many {# دورة منشورة على موقعك} other {# دورة منشورة على موقعك}}. شارك الرابط مع متعلّميك. | `studio.overview.site.live` |
| موقعك جاهز، ولا دورات منشورة عليه بعد. | `studio.overview.site.noCourses` |
| لم يُعدّ عنوان موقعك بعد. | `studio.overview.site.none` |

## الاستوديو: الدورات والمحرر (75)

| النص | المفتاح |
|---|---|
| حالة الدورات | `studio.courses.status` |
| تعديل {title} | `studio.courses.editNamed` |
| فتح {title} | `studio.courses.openNamed` |
| تعديل الدورة | `studio.courses.editCourse` |
| تحرير الدورة | `studio.courses.editTitle` |
| خيارات {title} | `studio.courses.menu` |
| اسم الدورة | `studio.courses.name` |
| وصف الدورة | `studio.courses.description` |
| بعد الإنشاء تفتح صفحة الدورة لتضيف الغلاف والدروس. | `studio.courses.createHint` |
| تعذّر تحميل الدورات. | `studio.courses.loadFailed` |
| تعذّر تحميل الدورة. تحقّق من الاتصال ثم أعد المحاولة. | `studio.courses.courseFailed` |
| تظهر أحدث {shown} دورة من {total}. ابحث بالاسم للوصول إلى الباقي. | `studio.courses.onlyFirst` |
| غير معروضة للبيع: لا دروس فيها. | `studio.courses.blocked.NO_LESSONS` |
| غير معروضة للبيع: لا درس جاهز للمشاهدة بعد. | `studio.courses.blocked.NO_READY_LESSON` |
| غير معروضة للبيع: لا وسيلة دفع مفعّلة ولا أكواد وصول. | `studio.courses.blocked.NO_PAYMENT_ROUTE` |
| أنشئ دورتك الأولى | `studio.courses.empty.title` |
| ابدأ باسمها، ثم أضف الغلاف والدروس والسعر، وانشرها على موقعك عندما تكتمل. | `studio.courses.empty.hint` |
| لا دورات بهذا الاسم | `studio.courses.empty.search` |
| لا مسودات الآن | `studio.courses.empty.DRAFT` |
| لا دورات منشورة بعد | `studio.courses.empty.PUBLISHED` |
| الأرشيف فارغ | `studio.courses.empty.ARCHIVED` |
| ينقصها ما يلي قبل عرضها للبيع. | `studio.courses.standing.missing` |
| منشورة على موقعك ومتاحة. أرسل رابطها إلى متعلّميك. | `studio.courses.standing.live` |
| منشورة على موقعك، لكن لا يمكن لأحد الحصول عليها الآن. | `studio.courses.standing.offSale` |
| مكتملة وجاهزة للنشر. | `studio.courses.standing.nothingMissing` |
| يعتمد هذا على آخر نسخة محفوظة. احفظ تعديلاتك ليتحدّث. | `studio.courses.standing.asSaved` |
| لا دروس بعد | `studio.courses.content.empty` |
| تنقسم الدورة إلى أقسام، وفي كل قسم دروسه. أضف الدرس الأول وننشئ له قسمًا يمكنك تغيير اسمه. | `studio.courses.content.emptyHint` |
| إضافة الدرس الأول | `studio.courses.content.addFirst` |
| القسم الأول | `studio.courses.content.firstSection` |
| إضافة درس إلى {section} | `studio.courses.content.addLessonTo` |
| مثال: الأساسيات | `studio.courses.content.newSectionPlaceholder` |
| تغيير اسم القسم | `studio.courses.content.renameSection` |
| تحريك {title} لأعلى | `studio.courses.content.moveUp` |
| تحريك {title} لأسفل | `studio.courses.content.moveDown` |
| نُقل {title} إلى الموضع {position} من {total} | `studio.courses.content.moved` |
| خيارات {title} | `studio.courses.content.options` |
| حذف {title} | `studio.courses.content.deleteNamed` |
| عرض كل الدروس ({count}) | `studio.courses.content.showAll` |
| حل المشكلة | `studio.courses.content.fixVideo` |
| العنوان الفرعي والمستوى والتصنيف وما سيتعلّمه المشتري. كلها اختيارية. | `studio.courses.sales.none` |
| {count, plural, one {حقل واحد مكتوب من 6} two {حقلان مكتوبان من 6} other {# حقول مكتوبة من 6}} | `studio.courses.sales.filled` |
| حذف السطر {n} | `studio.courses.sales.remove` |
| غلاف الدورة | `studio.courses.cover.title` |
| غلاف الدورة | `studio.courses.cover.alt` |
| اختيار صورة من جهازك | `studio.courses.cover.choose` |
| تغيير الصورة | `studio.courses.cover.replace` |
| اكتب 0 إذا كانت الدورة مجانية. | `studio.courses.price.hint` |
| كيف يحصل المتعلّم على الدورة | `studio.courses.channels.title` |
| الشراء من موقعك | `studio.courses.channels.checkout` |
| يظهر زر الشراء، ويحوّل المشتري المبلغ ثم يرفع الإيصال. | `studio.courses.channels.checkoutHint` |
| لا وسيلة دفع مفعّلة بعد، لذلك لا يظهر زر الشراء. | `studio.courses.channels.noMethods` |
| لمن دفع لك خارج الموقع: ترسل إليه كودًا يفتح الدورة. | `studio.courses.channels.codeHint` |
| بإيقاف الاثنين لا يستطيع أحد شراء الدورة أو فتحها. | `studio.courses.channels.noneWarning` |
| الأرشفة والحذف | `studio.courses.manage.title` |
| لإخفاء الدورة عن موقعك أو حذفها. | `studio.courses.manage.summary` |
| اكتب اسم الدورة أولًا. | `studio.courses.bar.needsName` |
| يُرفع الغلاف الآن. يمكنك الحفظ عند اكتماله. | `studio.courses.bar.coverUploading` |
| لديك تعديلات غير محفوظة | `studio.courses.bar.unsaved` |
| حفظ كمسودة | `studio.courses.bar.saveDraft` |
| نشر الدورة | `studio.courses.bar.publish` |
| مغادرة الصفحة بدون حفظ؟ | `studio.courses.leave.title` |
| لديك تعديلات لم تُحفظ، وستضيع إذا غادرت الآن. | `studio.courses.leave.body` |
| مغادرة بدون حفظ | `studio.courses.leave.confirm` |
| في قسم: {section} | `studio.courses.lesson.inSection` |
| مثال: مقدمة الدورة | `studio.courses.lesson.titlePlaceholder` |
| اختر ملف فيديو أو اسحبه إلى هنا | `studio.courses.lesson.dropVideo` |
| يُرفع الفيديو الآن. اترك هذه النافذة مفتوحة حتى يكتمل الرفع. | `studio.courses.lesson.keepOpen` |
| رابط ملف يمكن لأي شخص فتحه. | `studio.courses.lesson.urlHint` |
| احفظ الدرس، ثم أضف الأسئلة من قائمة الدروس. | `studio.courses.lesson.quizNext` |
| درس مجاني للمعاينة | `studio.courses.lesson.preview` |
| يمكن لأي زائر لموقعك مشاهدته قبل الشراء. | `studio.courses.lesson.previewHint` |
| ما زال الفيديو يُرفع. إذا أغلقت النافذة الآن يتوقف الرفع ويضيع ما رُفع منه. | `studio.courses.lesson.uploadWarning` |
| إيقاف الرفع والإغلاق | `studio.courses.lesson.stopUpload` |
| متابعة الرفع | `studio.courses.lesson.keepUploading` |

## الاستوديو: الطلبات (11)

| النص | المفتاح |
|---|---|
| حالة الطلب | `studio.orders.tabs` |
| البحث في الطلبات | `studio.orders.search` |
| الاسم أو رقم الطلب أو الهاتف أو الدورة | `studio.orders.searchPlaceholder` |
| الدورة أو الكتاب | `studio.orders.item` |
| فتح طلب {name} رقم {number} | `studio.orders.open` |
| مسح البحث والتصفية | `studio.orders.clear` |
| عرض كل الطلبات | `studio.orders.showAll` |
| البحث في كل الطلبات | `studio.orders.searchAll` |
| لا طلبات بهذه الحالة | `studio.orders.emptyTab` |
| جرّب كلمة أخرى، أو امسح البحث والتصفية. | `studio.orders.emptyMatchHint` |
| تعذّر إعداد الملف. حاول مرة أخرى. | `studio.orders.exportFailed` |

## الاستوديو: مراجعة الإيصال (16)

| النص | المفتاح |
|---|---|
| فتح صفحة الطلبات | `studio.review.allOrders` |
| يمكنك الاطلاع على هذا الطلب. قبوله أو رفضه يحتاج صلاحية إدارة الطلبات. | `studio.review.readOnly` |
| تأكد من وصول المبلغ إلى حسابك قبل قبول الطلب. | `studio.review.checkMoney` |
| تعذّر تنفيذ القرار. حاول مرة أخرى. | `studio.review.failed` |
| تعذّر تحميل الطلب. أغلق النافذة وحاول مرة أخرى. | `studio.review.loadFailed` |
| يُغلق هذا الطلب نهائيًا، ولا يمكن قبوله بعد ذلك. يمكن للمشتري تقديم طلب جديد. | `studio.review.cancelWarning` |
| نعم، ألغِ الطلب | `studio.review.confirmCancel` |
| إضافة ملاحظة داخلية | `studio.review.addNote` |
| تُحفظ عند قبول الطلب، ولا يراها المشتري. | `studio.review.noteHint` |
| سجل الطلب | `studio.review.history` |
| قدّم المشتري الطلب | `studio.review.event.placed` |
| رفع المشتري إيصالًا | `studio.review.event.receipt` |
| رُفض الإيصال | `studio.review.event.receiptRejected` |
| قُبل الطلب وسُجّل مدفوعًا | `studio.review.event.paid` |
| استُرد المبلغ | `studio.review.event.refunded` |
| أُلغي الطلب | `studio.review.event.cancelled` |

## الاستوديو: المتعلّمون (26)

| النص | المفتاح |
|---|---|
| حالة المتعلّم | `studio.learners.tabs` |
| البحث في المتعلّمين | `studio.learners.search` |
| الاسم أو البريد أو الهاتف | `studio.learners.searchPlaceholder` |
| التقدّم | `studio.learners.progress` |
| الدروس المكتملة: {done} من {total} | `studio.learners.progressLabel` |
| {count, plural, =0 {لا كتب} one {كتاب واحد} two {كتابان} few {# كتب} many {# كتابًا} other {# كتاب}} | `studio.learners.books` |
| فتح بيانات {name} | `studio.learners.open` |
| يظهر {shown} من {total} | `studio.learners.shown` |
| اكتملت مقاعد خطتك، فلا يستطيع متعلّم جديد التسجيل في موقعك. | `studio.learners.seatsFull` |
| تعذّر تحميل المتعلّمين. | `studio.learners.failed` |
| تعذّر تحميل بيانات المتعلّم. أغلق النافذة وحاول مرة أخرى. | `studio.learners.loadFailed` |
| لا متعلّمين بهذه الحالة | `studio.learners.emptyTab` |
| عرض كل المتعلّمين | `studio.learners.showAll` |
| البحث في كل المتعلّمين | `studio.learners.searchAll` |
| جرّب جزءًا من الاسم أو البريد أو الهاتف. | `studio.learners.emptyMatchHint` |
| دوراته | `studio.learners.coursesTitle` |
| لم يحصل على أي دورة بعد. | `studio.learners.noCourses` |
| حصل عليها في {date} | `studio.learners.enrolledOn` |
| حصل عليه في {date} | `studio.learners.ownedOn` |
| {count, plural, =0 {لم يُنزَّل بعد} one {نُزِّل مرة واحدة} two {نُزِّل مرتين} few {نُزِّل # مرات} many {نُزِّل # مرة} other {نُزِّل # مرة}} | `studio.learners.downloads` |
| إلغاء الوصول إلى {title} | `studio.learners.revokeItem` |
| استعادة الوصول إلى {title} | `studio.learners.restoreItem` |
| هذا المتعلّم محظور، ولا يستطيع الدخول إلى حسابه على موقعك. | `studio.learners.blockedNote` |
| لن يستطيع الدخول إلى حسابه على موقعك حتى تلغي الحظر. تبقى دوراته وتقدّمه محفوظة، ويمكنك إلغاء الحظر في أي وقت. | `studio.learners.blockWarning` |
| نعم، احظره | `studio.learners.confirmBlock` |

## الاستوديو: وسائل الدفع (19)

| النص | المفتاح |
|---|---|
| تعذّر تحميل حساباتك. تحقّق من الاتصال ثم أعد المحاولة. | `studio.payments.failed` |
| إضافة حساب | `studio.payments.add` |
| إظهار {name} عند الدفع | `studio.payments.showNamed` |
| نسخ رقم {name} | `studio.payments.copyNamed` |
| لا حسابات استلام بعد | `studio.payments.emptyTitle` |
| أضف الحساب الذي يحوّل إليه المتعلّمون ثمن دوراتك: إنستا باي أو محفظة أو حساب بنكي. | `studio.payments.emptyHint` |
| كيف يصلك المبلغ؟ | `studio.payments.how` |
| اسم يراه المتعلّم بدل اسم الوسيلة. اتركه فارغًا إن لم تحتجه. | `studio.payments.labelHint` |
| يراها المتعلّم في صفحة الدفع. | `studio.payments.activeHint` |
| كما سيراه المتعلّم في شاشة التحويل، ليتأكد أنه حسابك. | `studio.payments.accountNameHint` |
| كل أسعار دوراتك بهذه العملة، ولا تتغير بعد أول عملية بيع. | `studio.payments.currencyHint` |
| دورات منشورة لا يمكن شراؤها الآن ({count}): {titles}{more, plural, =0 {} other { و# أخرى}}. فعّل حسابًا أو اقبل أكواد الوصول فيها. | `studio.payments.offSale` |
| اكتب رقم الحساب أولًا، فهو ما يحوّل إليه المتعلّم. | `studio.payments.needsNumber` |
| اكتب تعليمات الدفع أولًا، ليعرف المتعلّم كيف يدفع لك. | `studio.payments.needsInstructions` |
| حذف حساب {name}؟ | `studio.payments.removeNamed` |
| تُمسح بياناته ولن يظهر للمتعلّمين عند الدفع. الطلبات المسجّلة تبقى كما هي. | `studio.payments.removeBody` |
| ماذا يرى المتعلّم؟ | `studio.payments.learner.title` |
| عند الشراء يرى الحسابات المفعّلة فقط، بترتيبها هنا. يحوّل المبلغ إلى أحدها ثم يرفع الإيصال، وأنت تراجعه وتفتح له الدورة. | `studio.payments.learner.sees` |
| الدورات المجانية وأكواد الوصول لا تحتاج حسابًا. | `studio.payments.learner.notNeeded` |

## الاستوديو: واتساب (16)

| النص | المفتاح |
|---|---|
| رسائل الطلبات تصل المشتري من رقمك أنت. | `studio.whatsapp.subtitle` |
| رقمك | `studio.whatsapp.number` |
| اربط رقم واتساب الذي تراسل منه طلابك. تمسح رمزاً من هاتفك مرة واحدة. | `studio.whatsapp.notLinked` |
| أبقِ هذا الهاتف متصلاً بالإنترنت لتستمر الرسائل. | `studio.whatsapp.keepPhone` |
| تتوقف رسائل الطلبات على واتساب حتى تربط رقماً مرة أخرى. رسائل البريد تستمر كما هي. | `studio.whatsapp.unlinkBody` |
| رسائل الطلبات | `studio.whatsapp.messages` |
| أرسل خطوات الطلب على واتساب | `studio.whatsapp.switch` |
| رسائل البريد تُرسل في كل الأحوال، وهذه زيادة عليها. | `studio.whatsapp.switchHint` |
| التشغيل محفوظ، ولن تُرسل أي رسالة حتى تربط رقمك. | `studio.whatsapp.needsNumber` |
| عند تسجيل الطلب: المبلغ وحساب التحويل ورابط رفع الإيصال. | `studio.whatsapp.list.placed` |
| عند قبول الدفع: رابط الدورة أو الملف. | `studio.whatsapp.list.approved` |
| عند رفض الإيصال: السبب ورابط رفع إيصال آخر. | `studio.whatsapp.list.rejected` |
| عند تسجيل استرجاع المبلغ. | `studio.whatsapp.list.refunded` |
| تصل الرسالة لمن كتب رقم هاتفه عند إنشاء حسابه فقط. | `studio.whatsapp.phoneNote` |
| لم يُحفظ التغيير. تأكد من اتصالك وحاول مرة أخرى. | `studio.whatsapp.saveFailed` |
| تعذّر تحميل الإعداد. حاول مرة أخرى. | `studio.whatsapp.loadFailed` |

## الاستوديو: تخصيص موقعي (39)

| النص | المفتاح |
|---|---|
| تعذّر تحميل بيانات موقعك. تحقّق من الاتصال ثم أعد المحاولة. | `studio.site.failed` |
| ما يقرأه الزائر أولًا | `studio.site.words.title` |
| السطر الذي تحته | `studio.site.words.line` |
| صورة الواجهة | `studio.site.words.image` |
| نبذة عنك | `studio.site.words.about` |
| تظهر في الصفحة الرئيسية وفي صفحة «من نحن». اتركها فارغة وسيختفي القسم من الصفحة الرئيسية. | `studio.site.words.aboutHint` |
| لون آخر | `studio.site.color.other` |
| رمز اللون | `studio.site.color.code` |
| أخضر زمردي | `studio.site.color.names.12836a` |
| أخضر مائل إلى الأزرق | `studio.site.color.names.0f766e` |
| أزرق | `studio.site.color.names.1d4ed8` |
| نيلي داكن | `studio.site.color.names.2918bc` |
| نيلي | `studio.site.color.names.4f46e5` |
| بنفسجي | `studio.site.color.names.7c3aed` |
| أحمر | `studio.site.color.names.be123c` |
| برتقالي | `studio.site.color.names.ea580c` |
| ذهبي | `studio.site.color.names.ca8a04` |
| أخضر | `studio.site.color.names.15803d` |
| كحلي | `studio.site.color.names.0f172a` |
| ابدأ الرابط بـ https:// وإلا فلن يُحفظ. | `studio.site.image.notALink` |
| لا تظهر صورة من هذا الرابط. تأكد أنه رابط الصورة نفسها. | `studio.site.image.broken` |
| معاينة الموقع كاملًا | `studio.site.preview.full` |
| موقعك بتعديلاتك الحالية، حتى قبل حفظها. | `studio.site.preview.fullHint` |
| عنوان موقعك | `studio.site.preview.address` |
| باقي أقسام موقعك | `studio.site.rest.title` |
| الشعار النصي والأيقونات | `studio.site.panel.brand` |
| سطر تحت الاسم، وشعار مصغّر، وأيقونة المتصفّح | `studio.site.panel.brandDesc` |
| شكل البانر وزره وشاراته والسطر الصغير فوق العنوان | `studio.site.panel.heroDesc` |
| عنوان القسم وصورته ورسالتك وطريقتك في التعليم | `studio.site.panel.aboutDesc` |
| إظهار هذا القسم في موقعك | `studio.site.show` |
| {count, plural, one {عنصر واحد} two {عنصران} few {# عناصر} many {# عنصرًا} other {# عنصر}} | `studio.site.items` |
| موقع آخر | `studio.site.otherSite` |
| تميّز | `studio.site.icons.sparkles` |
| جائزة | `studio.site.icons.award` |
| بلا نهاية | `studio.site.icons.infinity` |
| هاتف | `studio.site.icons.smartphone` |
| درع | `studio.site.icons.shield` |
| سماعة | `studio.site.icons.headphones` |
| علامة صح | `studio.site.icons.check` |

## الاستوديو: الأكواد (45)

| النص | المفتاح |
|---|---|
| إنشاء أكواد | `studio.codes.create` |
| حالة الكود | `studio.codes.tabs` |
| صالحة | `studio.codes.tab.valid` |
| غير صالحة | `studio.codes.tab.over` |
| صالح | `studio.codes.state.active` |
| انتهت صلاحيته | `studio.codes.state.expired` |
| استُخدم بالكامل | `studio.codes.state.used` |
| {count, plural, =0 {لم يستخدم أحد أكوادك بعد.} one {استُخدمت أكوادك مرة واحدة.} two {استُخدمت أكوادك مرتين.} few {استُخدمت أكوادك # مرات.} many {استُخدمت أكوادك # مرة.} other {استُخدمت أكوادك # مرة.}} | `studio.codes.redeemed` |
| البحث في الأكواد | `studio.codes.search` |
| الكود أو الوصف أو الدورة | `studio.codes.searchPlaceholder` |
| الكود | `studio.codes.code` |
| {used}، بلا حد | `studio.codes.openUses` |
| صالح حتى | `studio.codes.until` |
| بلا تاريخ انتهاء | `studio.codes.noExpiry` |
| نسخ الكود {code} | `studio.codes.copy` |
| إيقاف الكود {code} | `studio.codes.switchOffCode` |
| تفعيل الكود {code} | `studio.codes.switchOnCode` |
| حذف الكود {code} | `studio.codes.deleteCode` |
| تعذّر تحميل الأكواد. | `studio.codes.failed` |
| لا أكواد بعد | `studio.codes.empty` |
| أنشئ كودًا وأرسله إلى متعلّم دفع لك خارج الموقع، فيفتح به الدورة التي اخترتها. | `studio.codes.emptyHint` |
| الكود يفتح دورة. أنشئ دورة أولًا، ثم أنشئ لها أكوادًا. | `studio.codes.emptyNoCourses` |
| لا أكواد بهذه الحالة | `studio.codes.emptyTab` |
| عرض كل الأكواد | `studio.codes.showAll` |
| البحث في كل الأكواد | `studio.codes.searchAll` |
| جرّب جزءًا من الكود أو وصفه أو اسم الدورة. | `studio.codes.emptyMatchHint` |
| حذف هذا الكود؟ | `studio.codes.confirmDelete` |
| يُحذف نهائيًا ولا يعمل بعدها. | `studio.codes.deleteBody` |
| من استخدموه من قبل تبقى دوراتهم مفتوحة. | `studio.codes.deleteUsed` |
| الدورات التي يفتحها الكود | `studio.codes.form.courses` |
| تعذّر تحميل الدورات. أغلق النافذة وحدّث الصفحة. | `studio.codes.form.coursesFailed` |
| لا تقبل هذه الدورة الأكواد الآن. فعّل قبولها من إعدادات الدورة. | `studio.codes.form.codesOff` |
| غير منشورة. لا يفتحها الكود قبل نشرها. | `studio.codes.form.notLive` |
| عدد الأكواد | `studio.codes.form.count` |
| من 1 إلى 500 كود في المرة الواحدة. | `studio.codes.form.countHint` |
| كم متعلّمًا يستخدم الكود الواحد؟ | `studio.codes.form.uses` |
| متعلّم واحد | `studio.codes.form.once` |
| عدد محدد | `studio.codes.form.limited` |
| عدد المتعلّمين لكل كود | `studio.codes.form.limit` |
| آخر يوم لاستخدامه (اختياري) | `studio.codes.form.expires` |
| اتركه فارغًا ليبقى صالحًا بلا تاريخ انتهاء. | `studio.codes.form.expiresHint` |
| وصف لك وحدك (اختياري) | `studio.codes.form.label` |
| {count, plural, one {كودك جاهز} two {الكودان جاهزان} few {# أكواد جاهزة} many {# كودًا جاهزًا} other {# كود جاهز}} | `studio.codes.madeTitle` |
| انسخ الأكواد وأرسلها إلى متعلّميك. تجدها دائمًا في هذه الصفحة. | `studio.codes.madeHint` |
| {count, plural, one {نسخ الكود} other {نسخ كل الأكواد}} | `studio.codes.copyAll` |

## الاستوديو: الكتب (59)

| النص | المفتاح |
|---|---|
| إضافة كتاب | `studio.books.create` |
| بعد الإنشاء تفتح صفحة الكتاب لتضيف الملفات والغلاف. | `studio.books.createHint` |
| حالة الكتاب | `studio.books.tabs` |
| البحث في الكتب | `studio.books.search` |
| اسم الكتاب أو كلمة من وصفه | `studio.books.searchPlaceholder` |
| الكتاب | `studio.books.book` |
| معه عيّنة مجانية | `studio.books.hasSample` |
| منشور · غير متاح للبيع | `studio.books.offSale` |
| لا وسيلة دفع مفعّلة، لذلك لا يظهر زر الشراء على موقعك. | `studio.books.unpayable` |
| أضف ملفًا قبل النشر | `studio.books.publishBlocked` |
| تعذّر تحميل الكتب. | `studio.books.failed` |
| أضف كتابك الأول | `studio.books.empty` |
| كتاب أو ملف PDF أو كرّاسة ينزّلها المتعلّم بعد الشراء. ابدأ بالاسم والسعر، ثم ارفع الملف. | `studio.books.emptyHint` |
| لا مسودات الآن | `studio.books.emptyTab.DRAFT` |
| لا كتب منشورة بعد | `studio.books.emptyTab.PUBLISHED` |
| الأرشيف فارغ | `studio.books.emptyTab.ARCHIVED` |
| يظهر أحدث {shown} من {total}. ابحث بالاسم للوصول إلى الباقي. | `studio.books.onlyFirst` |
| حذف الكتاب | `studio.books.delete` |
| يختفي من موقعك، ولا يمكن التراجع عن الحذف. الطلبات السابقة تبقى محفوظة. | `studio.books.deleteBody` |
| {count, plural, one {حصل عليه متعلّم واحد} two {حصل عليه متعلّمان} few {حصل عليه # متعلّمين} many {حصل عليه # متعلّمًا} other {حصل عليه # متعلّم}}. بعد الحذف لن يستطيع أحد تنزيله، ولا يمكن التراجع عن ذلك. | `studio.books.deleteOwned` |
| إخفاء الكتاب عن موقعك؟ | `studio.books.hideTitle` |
| {count, plural, one {حصل عليه متعلّم واحد} two {حصل عليه متعلّمان} few {حصل عليه # متعلّمين} many {حصل عليه # متعلّمًا} other {حصل عليه # متعلّم}}. لن يستطيع أحد تنزيله حتى تنشره من جديد. | `studio.books.hideOwned` |
| نعم، أخفِه | `studio.books.hide` |
| لم نجد هذا الكتاب | `studio.books.notFound` |
| ربما حُذف، أو أن الرابط غير صحيح. | `studio.books.notFoundHint` |
| تعذّر تحميل الكتاب. تحقّق من الاتصال ثم أعد المحاولة. | `studio.books.bookFailed` |
| بيانات الكتاب | `studio.books.details` |
| اسم الكتاب | `studio.books.name` |
| وصف الكتاب | `studio.books.description` |
| ماذا يجد فيه القارئ، ولمن كُتب؟ | `studio.books.descriptionPlaceholder` |
| غلاف الكتاب | `studio.books.cover` |
| سعر الكتاب | `studio.books.priceTitle` |
| اكتب 0 إذا كان الكتاب مجانيًا. | `studio.books.priceHint` |
| رابط الكتاب | `studio.books.linkTitle` |
| يفتح صفحة الكتاب على موقعك. أرسله إلى متعلّميك. | `studio.books.linkHint` |
| لإخفاء الكتاب عن موقعك أو حذفه. | `studio.books.manageSummary` |
| الأرشفة تخفيه عن موقعك. من حصل عليه لا يستطيع تنزيله حتى تنشره من جديد. | `studio.books.archiveHint` |
| اكتب اسم الكتاب أولًا. | `studio.books.needsName` |
| أضف ملفًا واحدًا على الأقل لتتمكّن من النشر. | `studio.books.needsFile` |
| الكتاب منشور، فلا بد أن يبقى فيه ملف واحد على الأقل. أضف ملفًا آخر أولًا أو أرجع الكتاب إلى مسودة. | `studio.books.lastFile` |
| نشر الكتاب | `studio.books.publish` |
| ما ينزّله المتعلّم، بهذا الترتيب. تُحفظ الملفات فور إضافتها. | `studio.books.files.hint` |
| لا ملفات بعد | `studio.books.files.empty` |
| ارفع ملف الكتاب ليصبح جاهزًا للنشر. | `studio.books.files.emptyHint` |
| يمكنك إضافة عيّنة مجانية يفتحها أي زائر قبل الشراء، مثل الفصل الأول. | `studio.books.files.noSample` |
| اختر ملفًا أو اسحبه إلى هنا | `studio.books.files.drop` |
| يُرفع الملف الآن. اترك هذه النافذة مفتوحة حتى يكتمل الرفع. | `studio.books.files.keepOpen` |
| ما زال الملف يُرفع. إذا أغلقت النافذة الآن يتوقف الرفع ويضيع ما رُفع منه. | `studio.books.files.uploadWarning` |
| اسم الملف | `studio.books.files.name` |
| هكذا يظهر للمتعلّم في قائمة التنزيل. | `studio.books.files.nameHint` |
| يفتحه أي زائر لموقعك بدون شراء. | `studio.books.files.sampleHint` |
| تعديل الملف | `studio.books.files.editTitle` |
| رفع ملف بدلًا منه | `studio.books.files.replace` |
| فتح {title} | `studio.books.files.open` |
| تعديل {title} | `studio.books.files.edit` |
| حذف هذا الملف؟ | `studio.books.files.removeTitle` |
| لن يظهر في الكتاب بعد الآن. | `studio.books.files.removeBody` |
| {count, plural, one {حصل على هذا الكتاب متعلّم واحد} two {حصل على هذا الكتاب متعلّمان} few {حصل على هذا الكتاب # متعلّمين} many {حصل على هذا الكتاب # متعلّمًا} other {حصل على هذا الكتاب # متعلّم}}. لن يستطيع أحد تنزيل هذا الملف بعد حذفه. | `studio.books.files.removeOwned` |
| الكتاب منشور، فلا بد أن يبقى فيه ملف واحد على الأقل. | `studio.books.files.removeLast` |

## الاستوديو: الاختبارات (60)

| النص | المفتاح |
|---|---|
| البحث في الاختبارات | `studio.quizzes.search` |
| اسم الاختبار أو الدورة | `studio.quizzes.searchPlaceholder` |
| {attempts, plural, one {محاولة واحدة} two {محاولتان} few {# محاولات} many {# محاولة} other {# محاولة}} حتى الآن، ونسبة النجاح {rate}% | `studio.quizzes.summary` |
| تعذّر تحميل الاختبارات. | `studio.quizzes.failed` |
| لا اختبارات بعد | `studio.quizzes.empty` |
| افتح إحدى دوراتك وأضف درسًا من نوع اختبار، أو أسئلة أسفل أي درس، فتظهر هنا مع نتائجها. | `studio.quizzes.emptyHint` |
| أسئلة داخل درس | `studio.quizzes.lessonQuestions` |
| بلا أسئلة | `studio.quizzes.noQuestions` |
| لا أحد بعد | `studio.quizzes.noAttempts` |
| متوسط الدرجة {score}% | `studio.quizzes.average` |
| تعديل الأسئلة | `studio.quizzes.editQuestions` |
| تعديل أسئلة {title} | `studio.quizzes.editNamed` |
| حذف هذا الاختبار؟ | `studio.quizzes.deleteTitle` |
| لا يظهر هذا الاختبار في أي درس. تُحذف أسئلته ونتائج من أجاب عنه، ولا يمكن التراجع عن الحذف. | `studio.quizzes.deleteBody` |
| حُذف الاختبار. | `studio.quizzes.deleted` |
| العودة إلى الاختبارات | `studio.quizzes.back` |
| لم نجد هذا الاختبار | `studio.quizzes.notFound` |
| ربما حُذف، أو أن الرابط غير صحيح. | `studio.quizzes.notFoundHint` |
| تعذّر تحميل نتائج الاختبار. تحقّق من الاتصال ثم أعد المحاولة. | `studio.quizzes.resultsFailed` |
| درجة النجاح {mark}%. | `studio.quizzes.passMark` |
| نجح {passed} من {total}. | `studio.quizzes.passedLearners` |
| لم ينجح | `studio.quizzes.notPassed` |
| لا أسئلة في هذا الاختبار بعد | `studio.quizzes.noQuestionsYet` |
| لا يستطيع المتعلّمون بدءه قبل إضافة أول سؤال. | `studio.quizzes.noQuestionsYetHint` |
| لا إجابات بعد | `studio.quizzes.noAnswers` |
| {of} إجابة صحيحة | `studio.quizzes.correct` |
| تغيّرت الأسئلة بعد محاولات سابقة، لذلك يشمل هذا التحليل ما أُجيب منذ آخر تعديل فقط. درجات المتعلّمين لم تتغيّر. | `studio.quizzes.rewritten` |
| تظهر هنا درجة كل متعلّم فور تسليمه الاختبار. | `studio.quizzes.noAttemptsHint` |
| حفظ الأسئلة | `studio.quizzes.builder.save` |
| {count, plural, =0 {لا نقاط} one {نقطة واحدة} two {نقطتان} few {# نقاط} many {# نقطة} other {# نقطة}} | `studio.quizzes.builder.points` |
| لكل سؤال خياران على الأقل، وتحدّد أنت الإجابة الصحيحة. يُصحَّح الاختبار تلقائيًا. | `studio.quizzes.builder.emptyHint` |
| أسئلة قصيرة يجيب عنها المتعلّم أسفل الدرس مباشرة. وهي اختيارية. | `studio.quizzes.builder.lessonHint` |
| أقل نسبة ينجح بها المتعلّم. | `studio.quizzes.builder.passMarkHint` |
| عدد المحاولات المسموح | `studio.quizzes.builder.attempts` |
| اتركه فارغًا ليعيد المتعلّم الاختبار كما يشاء. | `studio.quizzes.builder.attemptsHint` |
| السؤال {n} | `studio.quizzes.builder.question` |
| نص السؤال | `studio.quizzes.builder.prompt` |
| نوع الإجابة | `studio.quizzes.builder.type` |
| إجابة صحيحة واحدة | `studio.quizzes.builder.types.SINGLE` |
| أكثر من إجابة صحيحة | `studio.quizzes.builder.types.MULTIPLE` |
| صح أو خطأ | `studio.quizzes.builder.types.TRUE_FALSE` |
| الإجابات | `studio.quizzes.builder.options` |
| حدّد الإجابة الصحيحة بالضغط على الدائرة بجانبها. | `studio.quizzes.builder.markOne` |
| حدّد كل الإجابات الصحيحة بالضغط على المربع بجانبها. ينال المتعلّم النقاط إذا اختارها كلها دون غيرها. | `studio.quizzes.builder.markSome` |
| الإجابة {n} | `studio.quizzes.builder.option` |
| الإجابة {n} صحيحة | `studio.quizzes.builder.markCorrect` |
| حذف الإجابة {n} | `studio.quizzes.builder.removeOption` |
| صح | `studio.quizzes.builder.true` |
| تحريك السؤال {n} لأعلى | `studio.quizzes.builder.moveUp` |
| تحريك السؤال {n} لأسفل | `studio.quizzes.builder.moveDown` |
| حذف السؤال {n} | `studio.quizzes.builder.remove` |
| اكتب نص السؤال. | `studio.quizzes.builder.missing.prompt` |
| اكتب النقاط رقمًا صحيحًا من 1 إلى 100. | `studio.quizzes.builder.missing.points` |
| اكتب نص كل إجابة، أو احذف الفارغة. | `studio.quizzes.builder.missing.optionText` |
| حدّد إجابة صحيحة واحدة. | `studio.quizzes.builder.missing.correctOne` |
| حدّد إجابة صحيحة واحدة على الأقل. | `studio.quizzes.builder.missing.correctSome` |
| اكتب درجة النجاح رقمًا صحيحًا من 0 إلى 100. | `studio.quizzes.builder.settings.passMark` |
| اكتب عدد المحاولات رقمًا صحيحًا من 1 إلى 100، أو اتركه فارغًا. | `studio.quizzes.builder.settings.maxAttempts` |
| {count, plural, one {سُلِّم هذا الاختبار مرة واحدة} two {سُلِّم هذا الاختبار مرتين} few {سُلِّم هذا الاختبار # مرات} many {سُلِّم هذا الاختبار # مرة} other {سُلِّم هذا الاختبار # مرة}}. تبقى الدرجات كما هي، ويبدأ تحليل الأسئلة من جديد بعد الحفظ. | `studio.quizzes.builder.answered` |
| تُحذف كل الأسئلة ونتائج من أجاب عنها، ولا يمكن التراجع عن الحذف. يبقى الدرس كما هو. | `studio.quizzes.builder.removeWarning` |

## الاستوديو: المدونة (34)

| النص | المفتاح |
|---|---|
| كتابة مقال | `studio.blog.create` |
| تُفتح صفحة المقال بعد ذلك لتكتبه وتضيف غلافه. | `studio.blog.createHint` |
| نشر المقال | `studio.blog.publish` |
| حالة المقال | `studio.blog.tabs` |
| البحث في المقالات | `studio.blog.search` |
| عنوان المقال | `studio.blog.searchPlaceholder` |
| المقال | `studio.blog.post` |
| آخر تغيير | `studio.blog.when` |
| تعذّر تحميل المقالات. | `studio.blog.failed` |
| اكتب مقالك الأول | `studio.blog.empty` |
| نصائح أو درس قصير أو خبر. يظهر المقال المنشور على موقعك في صفحة المدونة. | `studio.blog.emptyHint` |
| لا توجد مقالات منشورة بعد | `studio.blog.emptyTab.PUBLISHED` |
| لا توجد مسودات الآن | `studio.blog.emptyTab.DRAFT` |
| يظهر أحدث {shown} من {total}. ابحث بالعنوان للوصول إلى الباقي. | `studio.blog.onlyFirst` |
| سيختفي من موقعك ويتوقف رابطه عن العمل، ولا يمكن التراجع عن ذلك. | `studio.blog.deleteBody` |
| اكتب المقال قبل نشره. | `studio.blog.needsBody` |
| المقال منشور، فلا يمكن أن يكون فارغًا. اكتب شيئًا، أو أعده إلى المسودات أولًا. | `studio.blog.liveNeedsBody` |
| المقال أطول من الحد المسموح. قسّمه إلى مقالين. | `studio.blog.tooLong` |
| اكتب عنوان المقال أولًا. | `studio.blog.needsTitle` |
| اكتب نهاية رابط المقال أولًا. | `studio.blog.needsSlug` |
| العودة إلى المقالات | `studio.blog.back` |
| تعديل المقال | `studio.blog.editTitle` |
| لم نجد هذا المقال | `studio.blog.notFound` |
| ربما حُذف، أو أن الرابط غير صحيح. | `studio.blog.notFoundHint` |
| تعذّر تحميل المقال. تحقّق من الاتصال ثم أعد المحاولة. | `studio.blog.postFailed` |
| عنوان المقال | `studio.blog.title` |
| مثال: خمس عادات تساعدك على المذاكرة | `studio.blog.titlePlaceholder` |
| نص المقال | `studio.blog.body` |
| أدوات النص | `studio.blog.toolbar` |
| اتركه فارغًا لإزالة الرابط. | `studio.blog.linkRemoveHint` |
| اسم الكاتب | `studio.blog.author` |
| نهاية رابط المقال | `studio.blog.slug` |
| حروف إنجليزية صغيرة وأرقام وشرطات فقط. | `studio.blog.slugHint` |
| المقال منشور. بعد الحفظ يتوقف الرابط القديم عن العمل عند من لديه. | `studio.blog.slugWarning` |

## الاستوديو: الحجوزات (64)

| النص | المفتاح |
|---|---|
| إضافة نموذج | `studio.bookings.create` |
| ما يظهر في الصفحة | `studio.bookings.view` |
| حالة الطلب | `studio.bookings.tabs` |
| البحث في الطلبات | `studio.bookings.search` |
| الاسم أو الهاتف أو الرسالة | `studio.bookings.searchPlaceholder` |
| فتح طلب {name} | `studio.bookings.openNamed` |
| تعذّر تحميل النماذج. | `studio.bookings.formsFailed` |
| عندما يملأ زائر نموذج حجز على موقعك يظهر طلبه هنا. أرسل إلى زوارك رابط النموذج. | `studio.bookings.emptyHint` |
| لا توجد طلبات مفتوحة الآن | `studio.bookings.emptyOpen` |
| لا توجد طلبات بهذه الحالة | `studio.bookings.emptyTab` |
| عرض النماذج وروابطها | `studio.bookings.toForms` |
| أضف أول نموذج حجز | `studio.bookings.first` |
| يملؤه الزائر على موقعك فيصلك طلبه هنا. اختر من أين تبدأ، ويمكنك تغيير الاسم والأسئلة قبل الحفظ. | `studio.bookings.firstHint` |
| إضافة نموذج آخر | `studio.bookings.another` |
| ليس لموقعك عنوان بعد، فلا يستطيع الزوار فتح هذه النماذج. | `studio.bookings.noSiteYet` |
| حجز استشارة | `studio.bookings.presets.consultation.title` |
| أخبرنا باختصار بما تحتاج إليه، واختر الموعد المناسب لك. سنتواصل معك لتأكيده. | `studio.bookings.presets.consultation.description` |
| يسأل الزائر عن اليوم والوقت. | `studio.bookings.presets.consultation.hint` |
| حجز دورة | `studio.bookings.presets.course.title` |
| اختر الدورة التي تريدها، وسنتواصل معك لإتمام الحجز. | `studio.bookings.presets.course.description` |
| يختار الزائر دورة من دوراتك. | `studio.bookings.presets.course.hint` |
| اختر الاسم والأسئلة بنفسك. | `studio.bookings.presets.blank.hint` |
| يسأل عن: | `studio.bookings.asks` |
| ،  | `studio.bookings.comma` |
| يظهر في: | `studio.bookings.placed` |
| قائمة الموقع والصفحة الرئيسية | `studio.bookings.placedBoth` |
| قائمة الموقع | `studio.bookings.placedNav` |
| رابطه المباشر فقط | `studio.bookings.placedLink` |
| {count, plural, one {واحد جديد} two {اثنان جديدان} few {# جديدة} many {# جديدًا} other {# جديد}} | `studio.bookings.newOnes` |
| حذف النموذج | `studio.bookings.deleteForm` |
| سيختفي من موقعك ويتوقف رابطه عن العمل. الطلبات التي وصلت منه تبقى هنا. | `studio.bookings.deleteFormBody` |
| تعذّر تحميل الطلب. ربما حُذف. | `studio.bookings.request.failed` |
| حساب المتعلّم | `studio.bookings.request.account` |
| ملاحظتك | `studio.bookings.request.note` |
| لا تظهر للزائر. | `studio.bookings.request.noteHint` |
| مثال: اتفقنا على الثلاثاء الساعة 7 مساءً | `studio.bookings.request.notePlaceholder` |
| حذف الطلب | `studio.bookings.request.delete` |
| احذفه إذا كان تجربة أو رسالة غير مرغوب فيها فقط. إذا تراجع الزائر عن طلبه فاختر حالة «ملغي» ليبقى الطلب مسجّلًا. | `studio.bookings.request.deleteBody` |
| اسم النموذج | `studio.bookings.editor.name` |
| يراه الزائر في القائمة وعلى الزر وفي أعلى الصفحة. | `studio.bookings.editor.nameHint` |
| مثال: حجز استشارة | `studio.bookings.editor.namePlaceholder` |
| سطر أو سطران تحت الاسم. | `studio.bookings.editor.descriptionHint` |
| يختار الزائر من دوراتك المنشورة. | `studio.bookings.editor.askCourseHint` |
| اليوم والوقت المفضّلان | `studio.bookings.editor.askDate` |
| يقترح الزائر موعدًا، ولا يُحجز شيء حتى تؤكده معه. | `studio.bookings.editor.askDateHint` |
| يمكن للزائر أن يتركه فارغًا. | `studio.bookings.editor.askEmailHint` |
| مساحة يكتب فيها الزائر ما يريده. | `studio.bookings.editor.askMessageHint` |
| سؤال من عندك | `studio.bookings.editor.question` |
| يجب أن يختار الزائر إجابة من الإجابات التي تكتبها. | `studio.bookings.editor.questionHint` |
| إجاباته | `studio.bookings.editor.choices` |
| حذف الإجابة {n} | `studio.bookings.editor.removeChoice` |
| أضف إجابات للسؤال، وإلا فلن يظهر في النموذج. | `studio.bookings.editor.needsChoices` |
| إحدى الإجابات طويلة. اجعل كل إجابة أقل من 80 حرفًا. | `studio.bookings.editor.choiceTooLong` |
| منشور على الموقع | `studio.bookings.editor.live` |
| عند إخفائه يختفي من موقعك وتبقى طلباته. | `studio.bookings.editor.liveHint` |
| نهاية رابط النموذج | `studio.bookings.editor.slug` |
| حروف إنجليزية صغيرة وأرقام وشرطات فقط. | `studio.bookings.editor.slugHint` |
| حروف إنجليزية صغيرة وأرقام وشرطات فقط. اتركه فارغًا لنختاره من الاسم. | `studio.bookings.editor.slugHintNew` |
| استخدم حروفًا إنجليزية صغيرة وأرقامًا وشرطات فقط، ولا تبدأ بشرطة أو تنتهِ بها. | `studio.bookings.editor.slugInvalid` |
| هذا الرابط مستخدم في نموذج آخر. اختر نهاية أخرى. | `studio.bookings.editor.slugTaken` |
| بعد الحفظ يتوقف الرابط القديم عن العمل عند من لديه. | `studio.bookings.editor.slugWarning` |
| الزر ورسالة الشكر | `studio.bookings.editor.words` |
| إذا تركته فارغًا يظهر على الزر «إرسال الطلب». | `studio.bookings.editor.submitLabelHint` |
| يراها الزائر بعد الإرسال. إذا تركتها فارغة تظهر رسالة جاهزة. | `studio.bookings.editor.successHint` |

## الاستوديو: الخطة (7)

| النص | المفتاح |
|---|---|
| الخطة والاستخدام | `studio.plan.title` |
| أين تقف خطتك، وما استخدمته من حدودها. | `studio.plan.subtitle` |
| عرض الخطة | `studio.plan.open` |
| حالة الخطة | `studio.plan.standing` |
| لا توجد خطة مسجّلة على هذا الحساب بعد. للاستفسار تواصل معنا. | `studio.plan.none` |
| لا تملك صلاحية عرض هذه الصفحة. | `studio.plan.noAccess` |
| تعذّر تحميل بيانات الخطة. حدّث الصفحة وحاول مرة أخرى. | `studio.plan.failed` |

## الاستوديو: الإطار والقائمة (28)

| النص | المفتاح |
|---|---|
| استوديو المدرب | `studio.shell.name` |
| الصفحة الرئيسية للاستوديو | `studio.shell.home` |
| القائمة الجانبية | `studio.shell.sidebar` |
| أقسام الاستوديو | `studio.shell.nav` |
| إغلاق القائمة | `studio.shell.closeMenu` |
| معاينة موقعي | `studio.shell.preview` |
| لا شيء ينتظرك الآن. | `studio.shell.nothingWaiting` |
| تخصيص موقعي | `studio.nav.lmsSite` |
| مساحة العمل | `studio.nav.group.workspace` |
| أدوات أخرى | `studio.nav.group.tools` |
| {count, plural, one {إيصال واحد بانتظار المراجعة} two {إيصالان بانتظار المراجعة} few {# إيصالات بانتظار المراجعة} many {# إيصالًا بانتظار المراجعة} other {# إيصال بانتظار المراجعة}} | `studio.nav.receiptsWaiting` |
| {count, plural, one {طلب حجز جديد واحد} two {طلبا حجز جديدان} few {# طلبات حجز جديدة} many {# طلب حجز جديدًا} other {# طلب حجز جديد}} | `studio.nav.bookingsWaiting` |
| {count, plural, one {عنصر واحد ينتظرك} two {عنصران ينتظرانك} few {# عناصر تنتظرك} many {# عنصرًا ينتظرك} other {# عنصر ينتظرك}} | `studio.nav.toolsWaiting` |
| {used} من {limit} | `studio.storage.usedOf` |
| {used} مستخدمة، ولم يُحدَّد حد | `studio.storage.usedNoLimit` |
| حساب المدرب | `studio.account.owner` |
| قائمة الحساب: {name} | `studio.account.menu` |
| انشر دورة أولًا، ثم شارك رابط موقعك مع متعلّميك. | `studio.next.publish` |
| فتح الدورات | `studio.next.publishAction` |
| أضف وسيلة دفع ليعرف المشتري إلى أين يحوّل المبلغ. | `studio.next.payment` |
| إضافة وسيلة دفع | `studio.next.paymentAction` |
| موقعك جاهز. شارك رابطه مع متعلّميك. | `studio.next.share` |
| فتح على موقعك | `studio.tools.openOnSite` |
| نسخ رابط {title} | `studio.tools.copyLink` |
| لا نتائج مطابقة | `studio.tools.noMatch` |
| جرّب كلمة أخرى أو جزءًا من الاسم. | `studio.tools.noMatchHint` |
| لديك تعديلات لم تُحفظ، وستضيع إذا أغلقت النافذة الآن. | `studio.tools.unsaved.note` |
| إغلاق بدون حفظ | `studio.tools.unsaved.discard` |

## المدرب: نصوص مشتركة وشاشة الدخول (101)

| النص | المفتاح |
|---|---|
| انتهت باقة منصة الكورسات. كورساتك وطلابك وطلباتك محفوظة كما هي. جدّد الباقة لتدخل من جديد. | `auth.planLapsed` |
| جدّد الباقة | `auth.planLapsedPay` |
| تواصل معنا على واتساب للتجديد | `auth.planLapsedContact` |
| منشورة · غير متاحة للبيع | `courses.status.OFF_SALE` |
| الدورة المدفوعة تحتاج طريقة شراء قبل النشر: فعّل وسيلة دفع أو اقبل أكواد الوصول. | `courses.editor.needsSaleRoute` |
| الدورة منشورة لكن لا يمكن شراؤها الآن. فعّل وسيلة دفع أو اقبل أكواد الوصول. الطلاب المشتركون فيها يحتفظون بوصولهم. | `courses.editor.offSaleNoRoute` |
| الدورة منشورة لكن بلا دروس، لذا لا تُعرض للبيع في موقعك. أضف درسًا لتعود للبيع. | `courses.editor.offSaleNoLessons` |
| الدورة منشورة لكن لا يوجد درس يمكن فتحه الآن: الفيديو قيد المعالجة أو فشلت معالجته. تعود للبيع تلقائيًا عند جاهزية درس. أعد محاولة الفيديو الفاشل أو أضف درسًا آخر. الطلاب المشتركون فيها يحتفظون بوصولهم. | `courses.editor.offSaleNotReady` |
| لا يوجد درس يمكن فتحه بعد: الفيديو قيد المعالجة أو فشلت معالجته. انشر الدورة عند جاهزيته، أو أضف درسًا آخر. | `courses.editor.notReadyToPublish` |
| احفظ تفاصيل الدورة أولاً، ثم افتح وسائل الدفع. | `courses.editor.saveFirst` |
| الفيديو قيد المعالجة | `courses.editor.mediaProcessing` |
| تعذّرت معالجة الفيديو | `courses.editor.mediaFailed` |
| بصيغة MP4 أو MOV أو WebM. تُرفع الملفات الكبيرة مباشرة وقد يستغرق ذلك بعض الوقت. | `courses.media.hint` |
| جارٍ التحقق من حالة الملف… | `courses.media.checking` |
| يمكنك حفظ الدرس ومغادرة الصفحة. تستمر المعالجة، ويظهر الفيديو للمتعلّمين عند اكتمالها. | `courses.media.processingLeave` |
| ما زالت معالجة الفيديو جارية. توقفنا عن المتابعة التلقائية، فحدّث الحالة أو عُد لاحقًا. | `courses.media.stillProcessing` |
| تعذّرت قراءة حالة الملف. تحقّق من الاتصال ثم حدّث الحالة. | `courses.media.statusUnreachable` |
| لم تتقدّم المعالجة منذ مدة طويلة. أعد المعالجة، ولن تحتاج إلى رفع الملف من جديد. | `courses.media.processingStuck` |
| تحديث الحالة | `courses.media.checkStatus` |
| إعادة المعالجة | `courses.media.retryProcessing` |
| تعذّرت معالجة هذا الفيديو. الملف الذي رفعته ما زال محفوظًا: أعد المعالجة أو ارفع ملفًا آخر. | `courses.media.processingFailedRetry` |
| رفع ملف آخر | `courses.media.uploadAnother` |
| انتهت صلاحية رابط الرفع قبل إرسال الملف. ارفع الملف من جديد. | `courses.media.uploadExpired` |
| انقطع الرفع قبل اكتماله. تحقّق من الاتصال ثم ارفع الملف من جديد. | `courses.media.uploadInterrupted` |
| رُفع الملف لكن تعذّر تأكيده. تحقّق من الاتصال ثم أعد المحاولة. | `courses.media.confirmFailed` |
| مساحة الوسائط في باقتك ممتلئة، فلم يُقبل الملف. رقِّ باقتك ثم ارفعه من جديد. | `courses.media.storageFull` |
| وصلت للحد الأقصى للدورات المنشورة. أرشف دورة أو رقِّ باقتك. | `courses.alerts.courseLimit` |
| وصلت للحد الأقصى للطلاب النشطين. راجع باقتك قبل إعادة التفعيل. | `courses.alerts.learnerLimit` |
| لا توجد طريقة لشراء هذه الدورة المدفوعة بعد. فعّل وسيلة دفع أو اقبل أكواد الوصول ثم انشرها. | `courses.alerts.notPurchasable` |
| لا يوجد في الدورة درس يمكن فتحه بعد. انتظر انتهاء معالجة الفيديو (أو أعد المحاولة إن فشلت)، أو أضف درسًا آخر، ثم انشرها. | `courses.alerts.contentNotReady` |
| نعم، اقبل الطلب | `courses.sales.confirmApprove` |
| هذا الطلب مرفوض، وقد أُبلغ المشتري بالرفض. قبوله الآن يسجّله مدفوعاً ويفتح للمشتري ما اشتراه. اقبله فقط إذا وصلك المبلغ فعلاً. | `courses.sales.approveRejectedWarning` |
| تغيّرت حالة هذا الطلب قبل تنفيذ الإجراء، فلم يُنفَّذ. هذه حالته الآن. | `courses.sales.stateChanged` |
| هذا المشتري دفع ثمن هذا العنصر بالفعل في الطلب {number}. ألغِ هذا الطلب، أو استرد ذلك الطلب أولاً. | `courses.sales.duplicatePaid` |
| تم الاسترداد. الوصول باقٍ لأن للمشتري طلباً مدفوعاً آخر لنفس العنصر. | `courses.sales.refundKept.other_paid_order` |
| تم الاسترداد. الوصول باقٍ لأن المشتري فتح الكورس بكود أيضاً. | `courses.sales.refundKept.code` |
| تم الاسترداد. الوصول باقٍ لأن المشتري كان يملكه قبل هذا الطلب. يمكنك إلغاء الوصول من صفحة المتعلمين. | `courses.sales.refundKept.other_access` |
| أُغلق مع الطلب | `courses.sales.receiptStatus.CLOSED` |
| سبق أن بعت بهذه العملة، لذا لا يمكن تغييرها من هنا. تواصل مع الدعم. | `courses.payments.currencyHasSales` |
| توجد طلبات بهذه العملة ما زالت بانتظار الدفع أو قيد المراجعة أو مرفوضة. أنهِها أولاً أو تواصل مع الدعم. | `courses.payments.currencyHasOpenOrders` |
| كورسات منشورة لا يمكن شراؤها الآن ({count}): {titles}{more, plural, =0 {} other { و# أخرى}}. فعّل وسيلة دفع أو اقبل أكواد الوصول فيها. | `courses.payments.offSaleCourses` |
| رابط الدورة | `courses.link.label` |
| نسخ رابط الدورة | `courses.link.copy` |
| فتح صفحة الدورة | `courses.link.open` |
| لم يُحدَّد حد | `lms.dashboard.storageUncapped` |
| استخدمت {percent}% من مساحة الوسائط في خطتك. اقتربت من الحد. | `lms.dashboard.storageNear` |
| مساحة الوسائط في خطتك ممتلئة. ملفاتك الحالية تعمل كما هي، ولن تُقبل ملفات جديدة حتى تزيد المساحة. | `lms.dashboard.storageFull` |
| تجاوزت مساحة الوسائط في خطتك بـ{over}. ملفاتك الحالية تعمل كما هي، ولن تُقبل ملفات جديدة حتى تزيد المساحة. | `lms.dashboard.storageOver` |
| خطتك | `lms.dashboard.plan.title` |
| تجربة مجانية: {days, plural, =0 {باقي أقل من يوم} one {باقي يوم واحد} two {باقي يومان} few {باقي # أيام} many {باقي # يومًا} other {باقي # يوم}}، تنتهي في {date} | `lms.dashboard.plan.trial` |
| انتهت تجربتك في {date} | `lms.dashboard.plan.trialEnded` |
| مدفوعة حتى {date} | `lms.dashboard.plan.active` |
| انتهت فترتك المدفوعة في {date} ولم تُجدَّد | `lms.dashboard.plan.ended` |
| خطتك متوقفة | `lms.dashboard.plan.paused` |
| المتعلّمون النشطون | `lms.dashboard.plan.usageLearners` |
| {used} من {limit} | `lms.dashboard.plan.usedOf` |
| {used} · لم يُحدَّد حد | `lms.dashboard.plan.noLimit` |
| سعرك | `lms.dashboard.plan.price` |
| ادفع وجدّد | `lms.dashboard.plan.pay` |
| يمكنك الدفع من «خطتك» أدناه. | `lms.dashboard.plan.payHint` |
| للتجديد تواصل معنا. | `lms.dashboard.plan.contact` |
| تنتهي تجربتك في {date}، {days, plural, =0 {بعد أقل من يوم} one {بعد يوم واحد} two {بعد يومين} few {بعد # أيام} many {بعد # يومًا} other {بعد # يوم}}. | `lms.dashboard.plan.bannerTrial` |
| انتهت تجربتك في {date}. | `lms.dashboard.plan.bannerTrialEnded` |
| تنتهي فترتك المدفوعة في {date}، {days, plural, =0 {بعد أقل من يوم} one {بعد يوم واحد} two {بعد يومين} few {بعد # أيام} many {بعد # يومًا} other {بعد # يوم}}. | `lms.dashboard.plan.bannerActive` |
| انتهت فترتك المدفوعة في {date} ولم تُجدَّد. | `lms.dashboard.plan.bannerEnded` |
| خطتك متوقفة. | `lms.dashboard.plan.bannerPaused` |
| خطوات قليلة ويصبح عندك رابط دورة ترسله لطلابك. | `lms.setup.subtitle` |
| شرح: {step} | `lms.setup.how` |
| فتح صفحة الدورة | `lms.setup.openCoursePage` |
| ضع هويتك على موقعك | `lms.setup.steps.site.title` |
| ارفع شعارك، أو اكتب الشعار النصي أو العنوان الرئيسي أو نبذة عنك، ثم احفظ. | `lms.setup.steps.site.body` |
| لم يُضبط عنوان موقعك بعد. تواصل معنا لتحديده. | `lms.setup.steps.site.bodyNoAddress` |
| عدّل موقعي | `lms.setup.steps.site.action` |
| أضف وسيلة دفع | `lms.setup.steps.payment.title` |
| الحساب الذي يحوّل عليه طلابك ثمن الدورة. الدورات المجانية والبيع بأكواد الوصول لا يحتاجان هذه الخطوة. | `lms.setup.steps.payment.body` |
| غير مطلوبة الآن: دورتك معروضة مجانًا أو بأكواد الوصول. | `lms.setup.steps.payment.notNeeded` |
| أضف وسيلة دفع | `lms.setup.steps.payment.action` |
| أنشئ دورة فيها درس جاهز | `lms.setup.steps.lesson.title` |
| أضف درسًا واحدًا على الأقل يستطيع الطالب فتحه. | `lms.setup.steps.lesson.body` |
| أكمل دورتك | `lms.setup.steps.lesson.actionContinue` |
| انشر الدورة | `lms.setup.steps.publish.title` |
| بعد النشر تظهر الدورة في موقعك ويصير لها رابط. | `lms.setup.steps.publish.body` |
| انشر الدورة | `lms.setup.steps.publish.action` |
| أرسل الرابط لأول طالب | `lms.setup.steps.learner.title` |
| انسخ رابط الدورة وأرسله لطلابك. تكتمل الخطوة عند تسجيل أول طالب في موقعك. | `lms.setup.steps.learner.body` |
| انشر دورة أولًا ليصير لها رابط ترسله. | `lms.setup.steps.learner.bodyNoLink` |
| انسخ رابط الدورة | `lms.setup.steps.learner.action` |
| يحتاجك الآن | `lms.attention.title` |
| {count, plural, one {إيصال تحويل واحد ينتظر مراجعتك} two {إيصالا تحويل ينتظران مراجعتك} few {{shown} إيصالات تحويل تنتظر مراجعتك} many {{shown} إيصال تحويل ينتظر مراجعتك} other {{shown} إيصال تحويل ينتظر مراجعتك}} | `lms.attention.receipts` |
| راجع الإيصالات | `lms.attention.receiptsAction` |
| دورة «{title}» منشورة وغير معروضة للبيع: {reason}. | `lms.attention.offSale` |
| لا دروس فيها | `lms.attention.reason.NO_LESSONS` |
| لا درس يمكن فتحه الآن | `lms.attention.reason.NO_READY_LESSON` |
| لا طريقة لشرائها | `lms.attention.reason.NO_PAYMENT_ROUTE` |
| افتحها لمعرفة السبب | `lms.attention.reason.other` |
| {count, plural, one {ودورة أخرى منشورة وغير معروضة للبيع.} two {ودورتان أخريان منشورتان وغير معروضتين للبيع.} few {و{shown} دورات أخرى منشورة وغير معروضة للبيع.} many {و{shown} دورة أخرى منشورة وغير معروضة للبيع.} other {و{shown} دورة أخرى منشورة وغير معروضة للبيع.}} | `lms.attention.offSaleMore` |
| تعذّرت معالجة فيديو درس «{lesson}» في دورة «{course}». | `lms.attention.failedVideo` |
| {count, plural, one {وفيديو آخر تعذّرت معالجته.} two {وفيديوان آخران تعذّرت معالجتهما.} few {و{shown} فيديوهات أخرى تعذّرت معالجتها.} many {و{shown} فيديو آخر تعذّرت معالجته.} other {و{shown} فيديو آخر تعذّرت معالجته.}} | `lms.attention.failedMore` |
| افتح الدورة | `lms.attention.openCourse` |
| أرقام تكتبها أنت، مثل سنوات خبرتك | `lms.site.blocks.stats.desc` |
| لم تُضَف أرقام، لذلك يُخفى هذا القسم من موقعك. | `lms.site.empty.stats` |

## السوبر أدمن (تقرؤه أنت فقط) (32)

| النص | المفتاح |
|---|---|
| تنظيف مساحة وسائط الدورات | `adminHealth.task.lms-storage-sweep` |
| بريد انتهاء خطة منصة الدورات | `adminHealth.task.lms-plan-mail` |
| مساحة وسائط الدورات قاربت الحد: {used} من {limit} ({percent}%). | `adminHealth.item.storage_near` |
| مساحة وسائط الدورات ممتلئة ({used} من {limit}) — رفع الملفات الجديدة مرفوض. | `adminHealth.item.storage_full` |
| مساحة وسائط الدورات تجاوزت الحد بـ{over} ({used} من {limit}) — رفع الملفات الجديدة مرفوض. | `adminHealth.item.storage_over` |
| الفترة المدفوعة لمنصة الدورات انتهت منذ {days} يومًا ولم تُجدَّد. | `adminHealth.item.lms_period_ended` |
| {percent}% من {cap}، قارب الحد | `adminLms.detail.storageNear` |
| ممتلئة: {percent}% من {cap} | `adminLms.detail.storageFull` |
| تجاوز {cap} بـ{over} | `adminLms.detail.storageOver` |
| يتبع حدود التجربة. | `adminLms.detail.limits.onTrial` |
| التجربة: {cap} | `adminLms.detail.limits.trialCap` |
| هذا العميل على تجربة لها حدودها، وتزول عند التفعيل. الرقم الذي تكتبه هنا يغلب حد التجربة ويبقى بعد التفعيل. | `adminLms.detail.limits.trialNote` |
| الفترة المدفوعة | `adminLms.detail.period.title` |
| التجربة تنتهي {date} | `adminLms.detail.period.trialEnds` |
| التجربة انتهت {date} | `adminLms.detail.period.trialEnded` |
| مدفوعة حتى {date} | `adminLms.detail.period.endsOn` |
| الفترة المدفوعة انتهت {date} ولم تُجدَّد. | `adminLms.detail.period.endedFlag` |
| لا يوجد تاريخ انتهاء | `adminLms.detail.period.noEnd` |
| التجديد للفترة المدفوعة فقط. فعّل منصة الدورات أو استأنفها من تبويب الاشتراك. | `adminLms.detail.period.notPaidHint` |
| تجديد فترة | `adminLms.detail.period.renew` |
| يضيف التجديد {interval, select, YEARLY {سنة} MONTHLY {شهرًا} other {فترة}} بعد {date}. | `adminLms.detail.period.confirmEarly` |
| الفترة انتهت. يبدأ التجديد من اليوم لمدة {interval, select, YEARLY {سنة} MONTHLY {شهر} other {فترة}}. | `adminLms.detail.period.confirmLate` |
| مرجع الدفع (اختياري) | `adminLms.detail.period.reference` |
| رقم الإيصال أو التحويل | `adminLms.detail.period.referencePlaceholder` |
| تم التجديد. مدفوعة حتى {date}. | `adminLms.detail.period.renewed` |
| هذا المرجع مسجّل من قبل. لم يُضف شيء. | `adminLms.detail.period.replayed` |
| تعذّر التجديد. | `adminLms.detail.period.failed` |
| آخر التجديدات | `adminLms.detail.period.history` |
| العميل وصل للحد الأقصى للدورات المنشورة. ارفع الحد من «حدود السعة» أولًا. | `adminLms.detail.courses.limitReached` |
| هذه الدورة مدفوعة وليس لها وسيلة دفع مفعّلة ولا أكواد وصول، لذا لا يمكن نشرها بعد. | `adminLms.detail.courses.notPurchasable` |
| لا يوجد في هذه الدورة درس يمكن فتحه بعد (الفيديو قيد المعالجة أو فشلت معالجته)، لذا لا يمكن نشرها بعد. | `adminLms.detail.courses.contentNotReady` |
| العميل وصل للحد الأقصى للمتعلمين النشطين. ارفع الحد من «حدود السعة» أولًا. | `adminLms.detail.learners.limitReached` |
