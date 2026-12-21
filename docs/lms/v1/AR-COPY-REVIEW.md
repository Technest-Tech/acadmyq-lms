# نصوص الواجهة الجديدة بالعربية، للمراجعة

لقطة يوم ٢٢ ديسمبر ٢٠٢٦ عند `5fab4e1`: كل نص عربي أُضيف أو تغيّر في `apps/web/messages/ar.json` منذ `4373e95`، وعددها 132. الملف للقراءة فقط: التصحيح يُكتب في `ar.json` نفسه (ومقابله في `en.json`)، ثم يُحذف هذا الملف. النص بين قوسين معقوفين مثل `{count}` متغير يملؤه النظام.

## شاشة الدخول (المدرب)

| النص | المفتاح |
|---|---|
| انتهت باقة منصة الكورسات. كورساتك وطلابك وطلباتك محفوظة كما هي. جدّد الباقة لتدخل من جديد. | `auth.planLapsed` |
| جدّد الباقة | `auth.planLapsedPay` |
| تواصل معنا على واتساب للتجديد | `auth.planLapsedContact` |

## لوحة المدرب

| النص | المفتاح |
|---|---|
| لم يُحدَّد حد | `lms.dashboard.storageUncapped` |
| استخدمت {percent}% من مساحة الوسائط في خطتك. اقتربت من الحد. | `lms.dashboard.storageNear` |
| مساحة الوسائط في خطتك ممتلئة. ملفاتك الحالية تعمل كما هي، ولن تُقبل ملفات جديدة حتى تزيد المساحة. | `lms.dashboard.storageFull` |
| تجاوزت مساحة الوسائط في خطتك بـ{over}. ملفاتك الحالية تعمل كما هي، ولن تُقبل ملفات جديدة حتى تزيد المساحة. | `lms.dashboard.storageOver` |
| خطتك | `lms.dashboard.plan.title` |
| تجربة مجانية: {days, plural, =0 {باقي أقل من يوم} one {باقي يوم واحد} two {باقي يومان} few {باقي # أيام} many {باقي # يومًا} other {باقي # يوم}}، تنتهي في {date} | `lms.dashboard.plan.trial` |
| تجربة مجانية | `lms.dashboard.plan.trialNoEnd` |
| انتهت تجربتك في {date} | `lms.dashboard.plan.trialEnded` |
| مدفوعة حتى {date} | `lms.dashboard.plan.active` |
| مفعّلة | `lms.dashboard.plan.activeNoEnd` |
| انتهت فترتك المدفوعة في {date} ولم تُجدَّد | `lms.dashboard.plan.ended` |
| خطتك متوقفة | `lms.dashboard.plan.paused` |
| شهري | `lms.dashboard.plan.interval.MONTHLY` |
| كل 3 شهور | `lms.dashboard.plan.interval.QUARTERLY` |
| كل 6 شهور | `lms.dashboard.plan.interval.SEMI_ANNUAL` |
| سنوي | `lms.dashboard.plan.interval.YEARLY` |
| الدورات المنشورة | `lms.dashboard.plan.usageCourses` |
| المتعلّمون النشطون | `lms.dashboard.plan.usageLearners` |
| مساحة الوسائط | `lms.dashboard.plan.usageStorage` |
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

## إدارة الكورسات عند المدرب

| النص | المفتاح |
|---|---|
| منشورة · غير متاحة للبيع | `courses.status.OFF_SALE` |
| الدورة المدفوعة تحتاج طريقة شراء قبل النشر: فعّل وسيلة دفع أو اقبل أكواد الوصول. | `courses.editor.needsSaleRoute` |
| الدورة منشورة لكن لا يمكن شراؤها الآن. فعّل وسيلة دفع أو اقبل أكواد الوصول. الطلاب المشتركون فيها يحتفظون بوصولهم. | `courses.editor.offSaleNoRoute` |
| الدورة منشورة لكن بلا دروس، لذا لا تُعرض للبيع في موقعك. أضف درسًا لتعود للبيع. | `courses.editor.offSaleNoLessons` |
| الدورة منشورة لكن لا يوجد درس يمكن فتحه الآن: الفيديو قيد المعالجة أو فشلت معالجته. تعود للبيع تلقائيًا عند جاهزية درس. أعد محاولة الفيديو الفاشل أو أضف درسًا آخر. الطلاب المشتركون فيها يحتفظون بوصولهم. | `courses.editor.offSaleNotReady` |
| لا يوجد درس يمكن فتحه بعد: الفيديو قيد المعالجة أو فشلت معالجته. انشر الدورة عند جاهزيته، أو أضف درسًا آخر. | `courses.editor.notReadyToPublish` |
| وسائل الدفع | `courses.editor.openPayments` |
| احفظ تفاصيل الدورة أولاً، ثم افتح وسائل الدفع. | `courses.editor.saveFirst` |
| الفيديو قيد المعالجة | `courses.editor.mediaProcessing` |
| تعذّرت معالجة الفيديو | `courses.editor.mediaFailed` |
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
| هذا المشتري دفع ثمن هذا العنصر بالفعل في الطلب {number}. ألغِ هذا الطلب، أو استرد ذلك الطلب أولاً. | `courses.sales.duplicatePaid` |
| تم الاسترداد. الوصول باقٍ لأن للمشتري طلباً مدفوعاً آخر لنفس العنصر. | `courses.sales.refundKept.other_paid_order` |
| تم الاسترداد. الوصول باقٍ لأن المشتري فتح الكورس بكود أيضاً. | `courses.sales.refundKept.code` |
| تم الاسترداد. الوصول باقٍ لأن المشتري كان يملكه قبل هذا الطلب. يمكنك إلغاء الوصول من صفحة المتعلمين. | `courses.sales.refundKept.other_access` |
| سبق أن بعت بهذه العملة، لذا لا يمكن تغييرها من هنا. تواصل مع الدعم. | `courses.payments.currencyHasSales` |
| توجد طلبات بهذه العملة ما زالت بانتظار الدفع أو قيد المراجعة أو مرفوضة. أنهِها أولاً أو تواصل مع الدعم. | `courses.payments.currencyHasOpenOrders` |
| كورسات منشورة لا يمكن شراؤها الآن ({count}): {titles}{more, plural, =0 {} other { و# أخرى}}. فعّل وسيلة دفع أو اقبل أكواد الوصول فيها. | `courses.payments.offSaleCourses` |

## موقع الطالب

| النص | المفتاح |
|---|---|
| الموقع لا يستقبل تسجيلات أو طلبات جديدة حالياً. | `learn.errors.siteLapsed` |
| الموقع لا يستقبل تسجيلات أو طلبات جديدة حالياً. لديك كورسات هنا؟ سجّل الدخول وتابع التعلّم. | `learn.lapsed.banner` |
| التسجيل غير متاح حاليًا. تواصل مع الأكاديمية لمعرفة موعد فتحه. | `learn.auth.registrationFull` |
| لديك وصول بالفعل لما يفتحه هذا الرمز، لذلك لم يُستخدم: | `learn.redeem.alreadyEnrolled` |
| استخدمت هذا الرمز من قبل. | `learn.redeem.alreadyUsed` |
| {count, plural, one {توجد دورة أخرى على هذا الرمز لم تُفتح بعد.} two {توجد دورتان أخريان على هذا الرمز لم تُفتحا بعد.} few {توجد # دورات أخرى على هذا الرمز لم تُفتح بعد.} other {توجد # دورة أخرى على هذا الرمز لم تُفتح بعد.}} أدخل الرمز نفسه مرة أخرى عند فتحها، ولن يُحسب استخدامًا جديدًا. | `learn.redeem.pending` |
| الدورة التي يفتحها هذا الرمز غير متاحة حاليًا. لم يُستخدم رمزك. جرّبه مرة أخرى لاحقًا. | `learn.redeem.notOpenYet` |
| غير متاح للشراء حالياً | `learn.catalog.notOnSale` |
| مدة الوصول حسب شروط الموقع | `learn.course.includesAccess` |
| ادفع عبر {methods}، ارفع الإيصال، ونفتح لك الكورس. | `learn.course.buyHint` |
| ادفع بالطريقة الموضحة عند الشراء، ارفع الإيصال، ونفتح لك الكورس. | `learn.course.buyHintPlain` |
| إنستا باي | `learn.course.buyMethod.INSTAPAY` |
| فودافون كاش | `learn.course.buyMethod.VODAFONE_CASH` |
| تحويل بنكي | `learn.course.buyMethod.BANK_TRANSFER` |
| أرسل إيصالاً جديداً | `learn.course.fixOrder` |
| لم نتمكن من تأكيد إيصالك. افتح الطلب لمعرفة السبب وأرسل إيصالاً جديداً. | `learn.course.orderRejectedHint` |
| هذا الدرس لم يعد معاينة مجانية. | `learn.player.previewEnded` |
| الاختبار يُفتح بعد الانضمام إلى الدورة. | `learn.player.previewQuiz` |
| هذا الدرس غير متاح حاليًا. | `learn.player.unavailable` |
| محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى. | `learn.player.tooMany` |
| هذا الفيديو غير متاح حاليًا. إذا استمر ذلك، تواصل مع الأكاديمية. | `learn.player.failed` |
| طلبك رقم {number} ينتظر إيصالاً جديداً. | `learn.checkout.resumeRejected` |
| بيانات التحويل غير معروضة حالياً. اطلبها من الأكاديمية، ثم ارفع الإيصال هنا. | `learn.orders.noMethod` |
| الموقع لا يستقبل مدفوعات جديدة حالياً. إذا كنت حوّلت المبلغ بالفعل، ارفع الإيصال هنا وسيُراجَع. | `learn.orders.siteLapsed` |
| لديك طلب أحدث لنفس الشراء برقم {number}. أكمل الدفع من هناك. | `learn.orders.replaced` |
| هذا الشراء مدفوع بالفعل في الطلب رقم {number}. لا تحوّل المبلغ مرة أخرى. | `learn.orders.alreadyPaid` |
| افتح الطلب {number} | `learn.orders.openOther` |

## السوبر أدمن: صفحة عميل الكورسات

| النص | المفتاح |
|---|---|
| {percent}% من {cap}، قارب الحد | `adminLms.detail.storageNear` |
| ممتلئة: {percent}% من {cap} | `adminLms.detail.storageFull` |
| تجاوز {cap} بـ{over} | `adminLms.detail.storageOver` |
| الفترة المدفوعة | `adminLms.detail.period.title` |
| تجربة | `adminLms.detail.period.state.trial` |
| انتهت التجربة | `adminLms.detail.period.state.trial_ended` |
| سارية | `adminLms.detail.period.state.active` |
| انتهت ولم تُجدَّد | `adminLms.detail.period.state.ended` |
| موقوفة | `adminLms.detail.period.state.paused` |
| شهري | `adminLms.detail.period.interval.MONTHLY` |
| سنوي | `adminLms.detail.period.interval.YEARLY` |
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
| إلغاء | `adminLms.detail.period.cancel` |
| تجديد | `adminLms.detail.period.confirm` |
| تم التجديد. مدفوعة حتى {date}. | `adminLms.detail.period.renewed` |
| هذا المرجع مسجّل من قبل. لم يُضف شيء. | `adminLms.detail.period.replayed` |
| تعذّر التجديد. | `adminLms.detail.period.failed` |
| آخر التجديدات | `adminLms.detail.period.history` |
| من {from} إلى {to} | `adminLms.detail.period.historyLine` |
| العميل وصل للحد الأقصى للدورات المنشورة. ارفع الحد من «حدود السعة» أولًا. | `adminLms.detail.courses.limitReached` |
| هذه الدورة مدفوعة وليس لها وسيلة دفع مفعّلة ولا أكواد وصول، لذا لا يمكن نشرها بعد. | `adminLms.detail.courses.notPurchasable` |
| لا يوجد في هذه الدورة درس يمكن فتحه بعد (الفيديو قيد المعالجة أو فشلت معالجته)، لذا لا يمكن نشرها بعد. | `adminLms.detail.courses.contentNotReady` |
| العميل وصل للحد الأقصى للمتعلمين النشطين. ارفع الحد من «حدود السعة» أولًا. | `adminLms.detail.learners.limitReached` |

## السوبر أدمن: صحة النظام

| النص | المفتاح |
|---|---|
| تنظيف مساحة وسائط الدورات | `adminHealth.task.lms-storage-sweep` |
| مساحة وسائط الدورات قاربت الحد: {used} من {limit} ({percent}%). | `adminHealth.item.storage_near` |
| مساحة وسائط الدورات ممتلئة ({used} من {limit}) — رفع الملفات الجديدة مرفوض. | `adminHealth.item.storage_full` |
| مساحة وسائط الدورات تجاوزت الحد بـ{over} ({used} من {limit}) — رفع الملفات الجديدة مرفوض. | `adminHealth.item.storage_over` |
| الفترة المدفوعة لمنصة الدورات انتهت منذ {days} يومًا ولم تُجدَّد. | `adminHealth.item.lms_period_ended` |
