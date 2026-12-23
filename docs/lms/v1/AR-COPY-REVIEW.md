# النصوص العربية الجديدة، للمراجعة

لقطة يوم ٢٣ ديسمبر ٢٠٢٦. كل نص عربي أُضيف أو تغيّر على هذا الفرع: 16 رسالة بريد، و830 نصاً في الواجهة، ثم 191 نصاً و4 رسائل مع الخصائص الأربع، ثم 611 نصاً ورسالتان مع الاختبارات والشهادات (أول قسم). النصوص المنقولة كما هي من شاشة قديمة (170) ليست هنا.

الملف للقراءة فقط. التصحيح يُكتب في `apps/web/messages/ar.json` (ومقابله في `en.json`)، والرسائل في `apps/api/app/Support/Lms/LmsMailCopy.php`، ثم يُحذف هذا الملف. النص بين قوسين معقوفين مثل `{count}`، أو بعد نقطتين مثل `:site`، متغير يملؤه النظام.

**سؤال واحد قبل القراءة** — الواجهة تخلط بين «دورة» (الأغلب) و«كورس» (نحو ٤٤ نصاً، منها زر الشراء وصفحات الطلب). أيهما نعتمد؟

## جديد: الاختبارات والشهادات V1-11 (611 نصاً ورسالتان)

### الرسائل (2)

| الرسالة | العنوان | النص | الزر | القناة |
|---|---|---|---|---|
| `quiz_graded` | ظهرت درجتك في «:item» | **تم تصحيح إجاباتك** أهلاً :name، صُحّحت إجاباتك في «:item». افتح الصفحة لتقرأ ما كُتب لك عليها. | شاهد التصحيح | بريد وواتساب |
| `owner_paper_waiting` | إجابات تنتظر تصحيحك: :item | **عندك إجابات تحتاج تصحيحاً** سلّم :name «:item»، وفيه إجابات لا يصححها غيرك. تظهر له النتيجة بعد أن تضع الدرجات. / تصلك رسالة واحدة في اليوم لكل اختبار، والقائمة كاملة في صفحة الاختبارات. | ابدأ التصحيح | بريد |

النص المطبوع على الشهادة لمن لم يكتب نصه: «شهادة إتمام»، «تُمنح هذه الشهادة الموثّقة بكل فخر إلى»، «تقديرًا لإتمام دورة «{course}» بنجاح وإظهار التزام متميّز بالتعلّم.»، «الإدارة الأكاديمية» (هي نفسها المطبوعة من قبل، ومكانها الآن `CertificateSettings`).

### موقع الطالب: الاختبارات والواجبات (107)

| النص | المفتاح |
|---|---|
| سُلِّمت هذه المحاولة من قبل، ربما من جهاز آخر. هذه نتيجتك الآن. | `learn.errors.quizAttemptClosed` |
| يكتمل هذا الدرس عند النجاح في الاختبار. | `learn.errors.quizNotPassed` |
| لا تظهر إجابات هذا الاختبار الآن. | `learn.errors.quizAnswersHidden` |
| انتهى وقت هذه المحاولة، وسُلِّمت إجاباتك المحفوظة. | `learn.errors.quizTimeOver` |
| لم يُفتح هذا الاختبار بعد. | `learn.errors.quizNotOpenYet` |
| أُغلق هذا الاختبار، ولا يمكن بدء محاولة جديدة. | `learn.errors.quizClosed` |
| لم يحن موعد محاولتك التالية بعد. | `learn.errors.quizWait` |
| محاولتك السابقة ما زالت بانتظار التصحيح. تستطيع المحاولة من جديد بعد ظهور درجتها. | `learn.errors.quizInGrading` |
| الملف أكبر من {max} ميغابايت. اختر ملفًا أصغر. | `learn.errors.quizFileTooLarge` |
| لم يصل الملف. تحقّق من الاتصال ثم أعد المحاولة. | `learn.errors.quizFileFailed` |
| هذا السؤال لا يقبل هذا النوع من الملفات. | `learn.errors.quizFileType` |
| بلغت العدد المسموح من الملفات لهذا السؤال. احذف ملفًا لتضيف غيره. | `learn.errors.quizFilesFull` |
| لا يستقبل الموقع ملفات الآن. تواصل مع المدرّب، وإجاباتك الأخرى محفوظة. | `learn.errors.quizFileNoRoom` |
| أنهيت كل الدروس. الشهادة تحتاج متوسط {needed}% في الاختبارات، ومتوسطك الآن {average}%. أعِد أي اختبار لترفعه، وتُحسب لك أفضل نتيجة. | `learn.player.certificateAverage` |
| ابدأ الاختبار | `learn.quiz.start` |
| تُحفظ إجاباتك أثناء الحل، ويمكنك التوقف ثم الإكمال من أي جهاز. | `learn.quiz.startHint` |
| {count, plural, one {سؤال واحد} two {سؤالان} few {# أسئلة} many {# سؤالًا} other {# سؤال}} | `learn.quiz.questions` |
| لم تُضَف أسئلة هذا الاختبار بعد. | `learn.quiz.empty` |
| أفضل درجة لك {score}%، والنجاح من {mark}%. تواصل مع المدرّب إذا احتجت محاولة أخرى. | `learn.quiz.usedUp` |
| هذا الاختبار مفتوح من قبل. إجاباتك السابقة محفوظة كما تركتها. | `learn.quiz.resumed` |
| راجع إجاباتك | `learn.quiz.review.open` |
| محاولاتك | `learn.quiz.review.mine` |
| المحاولة {n} | `learn.quiz.review.attempt` |
| ناجح | `learn.quiz.review.passed` |
| لم تنجح | `learn.quiz.review.notPassed` |
| الورقة غير محفوظة | `learn.quiz.review.noPaper` |
| رجوع | `learn.quiz.review.back` |
| إجاباتك في هذا الاختبار | `learn.quiz.review.title` |
| {right} صحيحة من {total} | `learn.quiz.review.rightOf` |
| إجابة صحيحة | `learn.quiz.review.right` |
| إجابة خاطئة | `learn.quiz.review.wrong` |
| النقاط: {earned} من {points} | `learn.quiz.review.points` |
| لم تُجب عن هذا السؤال | `learn.quiz.review.unanswered` |
| إجابتك صحيحة | `learn.quiz.review.chosenRight` |
| إجابتك | `learn.quiz.review.chosenWrong` |
| الإجابة الصحيحة | `learn.quiz.review.correct` |
| الشرح | `learn.quiz.review.explanation` |
| راجع إجاباتك في المحاولة {n} | `learn.quiz.review.openNamed` |
| انتهى الوقت | `learn.quiz.review.timedOut` |
| إجابتك: | `learn.quiz.review.yours` |
| الصحيح: | `learn.quiz.review.rightIs` |
| (بفارق {n} على الأكثر) | `learn.quiz.review.margin` |
| تركته فارغًا | `learn.quiz.review.leftEmpty` |
| الموضع {n} | `learn.quiz.review.place` |
| بانتظار التصحيح | `learn.quiz.review.waiting` |
| نلت جزءًا من نقاط هذا السؤال | `learn.quiz.review.partly` |
| ملاحظة المدرّب | `learn.quiz.review.comment` |
| تظهر هنا الأسئلة التي صحّحها المدرّب بنفسه. بقية الإجابات غير معروضة. | `learn.quiz.review.handMarkedOnly` |
| {count, plural, one {دقيقة واحدة} two {دقيقتان} few {# دقائق} many {# دقيقة} other {# دقيقة}} | `learn.quiz.duration` |
| يُفتح الاختبار في {date} | `learn.quiz.opensAt` |
| يُغلق في {date} | `learn.quiz.closesAt` |
| أُغلق الاختبار في {date} | `learn.quiz.closedAt` |
| يمكنك المحاولة من جديد في {date}. | `learn.quiz.retryAt` |
| أفضل درجة لك {score}%، والنجاح من {mark}%. | `learn.quiz.bestSoFar` |
| يبدأ العدّ حين تضغط الزر، ولا يتوقف إن أغلقت الصفحة. تُحفظ إجاباتك أثناء الحل، وتُسلَّم كما هي عند انتهاء الوقت. | `learn.quiz.startHintTimed` |
| السؤال التالي | `learn.quiz.next` |
| السؤال السابق | `learn.quiz.previous` |
| السؤال {n} من {total}.  | `learn.quiz.questionOf` |
| {count, plural, one {لم تُجب عن السؤال {list}. هل تسلّم إجاباتك كما هي؟} two {لم تُجب عن السؤالين {list}. هل تسلّم إجاباتك كما هي؟} other {لم تُجب عن الأسئلة {list}. هل تسلّم إجاباتك كما هي؟}} | `learn.quiz.blank` |
| نعم، أرسلها | `learn.quiz.submitAnyway` |
| الرجوع إلى ما تركته | `learn.quiz.backToBlank` |
| عرض النتيجة | `learn.quiz.seeResult` |
| خريطة الأسئلة | `learn.quiz.map.label` |
| أجبت عن {done} من {total} | `learn.quiz.map.answered` |
| السؤال {n}، لم تُجب عنه | `learn.quiz.map.empty` |
| السؤال {n}، أجبت عنه | `learn.quiz.map.done` |
| الوقت المتبقي للاختبار | `learn.quiz.timer.label` |
| الوقت المتبقي | `learn.quiz.timer.left` |
| {count, plural, one {بقيت دقيقة واحدة} two {بقيت دقيقتان} few {بقيت # دقائق} many {بقيت # دقيقة} other {بقيت # دقيقة}} | `learn.quiz.timer.near` |
| انتهى الوقت وسُلِّمت إجاباتك. | `learn.quiz.timer.ended` |
| ملف السؤال | `learn.quiz.media.question` |
| صورة الإجابة {n} | `learn.quiz.media.option` |
| إجابتك | `learn.quiz.answer.label` |
| اكتب إجابتك | `learn.quiz.answer.text` |
| اكتب الرقم | `learn.quiz.answer.number` |
| الفراغ {n} | `learn.quiz.answer.blank` |
| أكمل الفراغات | `learn.quiz.answer.blanksTitle` |
| اختر ما يناسبه | `learn.quiz.answer.match` |
| اختر لكل طرف ما يناسبه. | `learn.quiz.answer.matchHint` |
| رتّبها بالأسهم من الأول إلى الأخير. | `learn.quiz.answer.orderHint` |
| تحريك «{item}» لأعلى | `learn.quiz.answer.up` |
| تحريك «{item}» لأسفل | `learn.quiz.answer.down` |
| سُلِّمت إجاباتك وتنتظر التصحيح | `learn.quiz.waiting.title` |
| يصحّحها المدرّب بنفسه، وتصلك رسالة على بريدك عند ظهور درجتك. | `learn.quiz.waiting.text` |
| محاولتك الأخيرة ما زالت بانتظار التصحيح. | `learn.quiz.waiting.last` |
| اختر ملفًا | `learn.quiz.files.add` |
| أضف ملفًا آخر | `learn.quiz.files.addAnother` |
| {kinds}، حتى {max} ميغابايت للملف. | `learn.quiz.files.hint` |
| {count, plural, two {تستطيع إضافة ملفين.} few {تستطيع إضافة {shown} ملفات.} other {تستطيع إضافة {shown} ملف.}} | `learn.quiz.files.upTo` |
| صورة | `learn.quiz.files.kinds.IMAGE` |
| ملف PDF | `learn.quiz.files.kinds.PDF` |
| تسجيل صوتي | `learn.quiz.files.kinds.AUDIO` |
| جارٍ رفع {name} | `learn.quiz.files.sending` |
| حذف {name} | `learn.quiz.files.remove` |
| فتح | `learn.quiz.files.open` |
| فتح {name} | `learn.quiz.files.openNamed` |
| إعادة المحاولة | `learn.quiz.files.again` |
| تعذّر فتح الملف. | `learn.quiz.files.failed` |
| ابدأ الواجب | `learn.quiz.assignment.start` |
| تسليم الواجب | `learn.quiz.assignment.submit` |
| لم تُضَف أسئلة هذا الواجب بعد. | `learn.quiz.assignment.empty` |
| بدأت هذا الواجب من قبل. إجاباتك محفوظة كما تركتها. | `learn.quiz.assignment.resumed` |
| تسليم مرة أخرى | `learn.quiz.assignment.retake` |
| اجتزت هذا الواجب ({score}%). | `learn.quiz.assignment.alreadyPassed` |
| يُفتح الواجب في {date} | `learn.quiz.assignment.opensAt` |
| آخر موعد للتسليم {date} | `learn.quiz.assignment.closesAt` |
| انتهى موعد التسليم في {date} | `learn.quiz.assignment.closedAt` |

### موقع الطالب: الشهادة والتحقق منها (33)

| النص | المفتاح |
|---|---|
| هذه الدورة لا تمنح شهادة. | `learn.certificate.none` |
| تقدّمك في الدروس محفوظ، ويمكنك الرجوع إليها في أي وقت. | `learn.certificate.noneHint` |
| شهادتك تحتاج متوسطًا أعلى في الاختبارات. | `learn.certificate.averageLow` |
| متوسطك الآن {average}%، والشهادة تصدر من {needed}%. أعِد أي اختبار ما زالت لديك محاولات فيه، وتُحسب لك أفضل نتيجة. | `learn.certificate.averageLowHint` |
| العودة إلى الدورة | `learn.certificate.backToCourse` |
| شارك شهادتك | `learn.certificate.shareTitle` |
| من يفتح رابط التحقق يتأكد أن الشهادة صحيحة، ولا يرى إلا اسمك واسم الدورة وتاريخ الإصدار. | `learn.certificate.shareHint` |
| انسخ رابط التحقق | `learn.certificate.copyLink` |
| نُسخ الرابط | `learn.certificate.linkCopied` |
| أضفها إلى LinkedIn | `learn.certificate.linkedin` |
| أُلغيت هذه الشهادة. | `learn.certificate.revoked` |
| ألغاها صاحب الموقع. تواصل معه إن كنت ترى في ذلك خطأ. تقدّمك في الدروس محفوظ. | `learn.certificate.revokedHint` |
| مكان متكامل لاكتساب مهارات عملية ومتابعة تقدّمك مع {name}. | `learn.footer.descriptionWithoutCertificates` |
| ['تعلّم بالوتيرة التي تناسبك', 'شاهد من أي جهاز'] | `learn.defaults.badges` (تغيّر) |
| تعلّم وطبّق | `learn.defaults.steps.lastWithoutCertificate.title` |
| ادرس الدروس بالوتيرة التي تناسبك، وارجع إليها وقتما احتجت. | `learn.defaults.steps.lastWithoutCertificate.body` |
| شهادة عند إتمام الدورة | `learn.defaults.certificateBadge` |
| شهادة {name}: {course} | `learn.verify.cardTitle` |
| شهادة صحيحة. افتح الرابط لترى بياناتها. | `learn.verify.cardHint` |
| الشهادة صحيحة | `learn.verify.valid.title` |
| صادرة عن «{name}». قارن هذه البيانات بالمطبوع على الشهادة. | `learn.verify.valid.hint` |
| هذه الشهادة ملغاة | `learn.verify.revoked.title` |
| صدرت عن «{name}» ثم أُلغيت، فلم تعد صالحة. | `learn.verify.revoked.hint` |
| لا توجد شهادة بهذا الرقم | `learn.verify.unknown.title` |
| لم يصدر عن «{name}» الرقم {serial}. راجعه كما هو مطبوع على الشهادة. | `learn.verify.unknown.hint` |
| تعذّر التحقق الآن | `learn.verify.failed.title` |
| تعذّر التحقق الآن. راجع اتصالك ثم حاول مرة أخرى. | `learn.verify.failed.hint` |
| محاولات كثيرة من هذا الجهاز. انتظر دقيقة ثم حاول مرة أخرى. | `learn.verify.failed.busy` |
| الاسم | `learn.verify.learner` |
| الدورة | `learn.verify.course` |
| تاريخ الإصدار | `learn.verify.issued` |
| الرقم التسلسلي | `learn.verify.serial` |
| دورات الموقع | `learn.verify.toCourses` |

### الاستوديو: محرر الاختبار (127)

| النص | المفتاح |
|---|---|
| اختيار من إجابات، أو إجابة يكتبها المتعلّم، أو توصيل وترتيب. تكتب أنت الإجابة الصحيحة، ويُصحَّح الاختبار تلقائيًا. | `studio.quizzes.builder.emptyHint` (تغيّر) |
| إجابة قصيرة يكتبها | `studio.quizzes.builder.types.TEXT` |
| رقم | `studio.quizzes.builder.types.NUMBER` |
| أكمل الفراغ | `studio.quizzes.builder.types.BLANKS` |
| توصيل | `studio.quizzes.builder.types.MATCH` |
| ترتيب | `studio.quizzes.builder.types.ORDER` |
| إجابة طويلة تصحّحها أنت | `studio.quizzes.builder.types.LONG` |
| ملف يرفعه المتعلّم | `studio.quizzes.builder.types.FILE` |
| اكتب نص كل إجابة أو أضف لها صورة، أو احذف الفارغة. | `studio.quizzes.builder.missing.optionText` (تغيّر) |
| اكتب إجابة مقبولة واحدة على الأقل. | `studio.quizzes.builder.missing.accepted` |
| اكتب الرقم الصحيح. | `studio.quizzes.builder.missing.value` |
| اكتب الفارق المسموح رقمًا من صفر فأكثر، أو اتركه فارغًا. | `studio.quizzes.builder.missing.tolerance` |
| اكتب طرفي كل زوج، على أن تختلف إجابتان على الأقل. | `studio.quizzes.builder.missing.pairs` |
| اكتب كل عنصر أو احذف الفارغ، على أن يختلف عنصران على الأقل. | `studio.quizzes.builder.missing.items` |
| ضع ___ مكان الفراغ في نص السؤال، من فراغ واحد إلى 10. | `studio.quizzes.builder.missing.noBlank` |
| اكتب إجابة مقبولة واحدة على الأقل لكل فراغ. | `studio.quizzes.builder.missing.blanks` |
| اختر نوعًا واحدًا على الأقل من الملفات. | `studio.quizzes.builder.missing.kinds` |
| اكتب المدة بالدقائق رقمًا صحيحًا من 1 إلى 1440، أو اتركها فارغة. | `studio.quizzes.builder.settings.duration` |
| اختر موعد إغلاق بعد موعد الفتح. | `studio.quizzes.builder.settings.window` |
| {count, plural, one {سُلِّم هذا الاختبار مرة واحدة} two {سُلِّم هذا الاختبار مرتين} few {سُلِّم هذا الاختبار # مرات} many {سُلِّم هذا الاختبار # مرة} other {سُلِّم هذا الاختبار # مرة}}. تبقى الدرجات والإجابات كما هي، ويظهر التعديل لمن يبدأ الاختبار بعد الحفظ. | `studio.quizzes.builder.answered` (تغيّر) |
| متى يرى المتعلّم الإجابات الصحيحة؟ | `studio.quizzes.builder.showAnswers.label` |
| بعد أن ينجح أو تنتهي محاولاته | `studio.quizzes.builder.showAnswers.AFTER_DONE` |
| بعد كل محاولة | `studio.quizzes.builder.showAnswers.AFTER_ATTEMPT` |
| لا يراها أبدًا | `studio.quizzes.builder.showAnswers.NEVER` |
| يفتح ورقته بعد التسليم ويرى ما أخطأ فيه وشرح كل سؤال. من لم ينجح ولم تنتهِ محاولاته لا يرى شيئًا. | `studio.quizzes.builder.showAnswers.hint.AFTER_DONE` |
| يرى الإجابات قبل أن يعيد الاختبار. يناسب التدريب، لا الاختبار الذي تُبنى عليه شهادة. | `studio.quizzes.builder.showAnswers.hint.AFTER_ATTEMPT` |
| يرى درجته فقط. | `studio.quizzes.builder.showAnswers.hint.NEVER` |
| إضافة شرح للإجابة | `studio.quizzes.builder.explain` |
| إضافة شرح لإجابة السؤال {n} | `studio.quizzes.builder.explainNamed` |
| شرح الإجابة | `studio.quizzes.builder.explanation` |
| يظهر للمتعلّم مع الإجابة الصحيحة. | `studio.quizzes.builder.explanationHint` |
| الوقت والترتيب | `studio.quizzes.builder.time.title` |
| مدة للحل، ومواعيد فتح وإغلاق، وخلط الأسئلة. | `studio.quizzes.builder.time.summary` |
| {count, plural, one {دقيقة واحدة} two {دقيقتان} few {# دقائق} many {# دقيقة} other {# دقيقة}} | `studio.quizzes.builder.time.minutes` |
| {count, plural, one {ساعة واحدة} two {ساعتان} few {# ساعات} many {# ساعة} other {# ساعة}} | `studio.quizzes.builder.time.hours` |
| {count, plural, one {يوم واحد} two {يومان} few {# أيام} many {# يومًا} other {# يوم}} | `studio.quizzes.builder.time.days` |
| يُفتح {date} | `studio.quizzes.builder.time.opensSet` |
| يُغلق {date} | `studio.quizzes.builder.time.closesSet` |
| أسئلة مخلوطة | `studio.quizzes.builder.time.shuffleSet` |
| سؤالًا سؤالًا | `studio.quizzes.builder.time.oneByOneSet` |
| مدة الحل بالدقائق | `studio.quizzes.builder.time.duration` |
| بلا حد | `studio.quizzes.builder.time.noDuration` |
| يبدأ العدّ حين يفتح المتعلّم الورقة. عند انتهاء الوقت تُسلَّم إجاباته المحفوظة، ولو أغلق المتصفح. | `studio.quizzes.builder.time.durationHint` |
| الانتظار قبل المحاولة التالية | `studio.quizzes.builder.time.wait` |
| من تسليم المحاولة السابقة. | `studio.quizzes.builder.time.waitHint` |
| بلا انتظار | `studio.quizzes.builder.time.noWait` |
| موعد الفتح | `studio.quizzes.builder.time.opens_at` |
| موعد الإغلاق | `studio.quizzes.builder.time.closes_at` |
| لا يبدأ أحد قبله. بتوقيت {zone}. | `studio.quizzes.builder.time.opens_at_hint` |
| لا يبدأ أحد بعده. من بدأ قبله يكمل مدته، وإن لم تكن للاختبار مدة سُلِّمت ورقته عند الإغلاق. | `studio.quizzes.builder.time.closes_at_hint` |
| عرض الأسئلة سؤالًا سؤالًا | `studio.quizzes.builder.time.one_by_one` |
| مع خريطة يتنقل بها المتعلّم ويرى ما لم يُجب عنه. | `studio.quizzes.builder.time.one_by_one_hint` |
| خلط ترتيب الأسئلة | `studio.quizzes.builder.time.shuffle_questions` |
| لكل ورقة ترتيب مختلف. | `studio.quizzes.builder.time.shuffle_questions_hint` |
| خلط ترتيب الإجابات | `studio.quizzes.builder.time.shuffle_options` |
| لا يشمل أسئلة صح أو خطأ. لا تستخدمه إن كان عندك خيار مثل «كل ما سبق». | `studio.quizzes.builder.time.shuffle_options_hint` |
| درجة جزئية لمن أصاب بعض الإجابات | `studio.quizzes.builder.time.partial_credit` |
| لكل جزء صحيح نصيبه من النقاط، في الأسئلة ذات الإجابات المتعددة والتوصيل والترتيب والفراغات. وفي «أكثر من إجابة صحيحة» كل اختيار خاطئ يُنقص نصيبًا. | `studio.quizzes.builder.time.partial_credit_hint` |
| نص مع الصورة (اختياري) | `studio.quizzes.builder.optionWithMedia` |
| إضافة صورة | `studio.quizzes.builder.media.IMAGE` |
| إضافة صوت | `studio.quizzes.builder.media.AUDIO` |
| إضافة صورة إلى السؤال {n} | `studio.quizzes.builder.media.IMAGE_named` |
| إضافة صوت إلى السؤال {n} | `studio.quizzes.builder.media.AUDIO_named` |
| إضافة صورة إلى الإجابة {n} | `studio.quizzes.builder.media.option_named` |
| ملف السؤال | `studio.quizzes.builder.media.question` |
| حذف ملف السؤال {n} | `studio.quizzes.builder.media.remove` |
| حذف صورة الإجابة {n} | `studio.quizzes.builder.media.removeOption` |
| الإجابات المقبولة | `studio.quizzes.builder.spec.accepted` |
| اكتب كل إجابة في سطر. لا تهم الهمزات ولا التشكيل ولا التاء المربوطة ولا حالة الحروف اللاتينية ولا نوع الأرقام. | `studio.quizzes.builder.spec.acceptedHint` |
| إجابة في كل سطر | `studio.quizzes.builder.spec.acceptedPlaceholder` |
| الرقم الصحيح | `studio.quizzes.builder.spec.value` |
| يكتبه المتعلّم بالأرقام العربية أو اللاتينية. | `studio.quizzes.builder.spec.valueHint` |
| الفارق المسموح | `studio.quizzes.builder.spec.tolerance` |
| بالزيادة أو النقصان. اتركه فارغًا إن كان المطلوب الرقم نفسه. | `studio.quizzes.builder.spec.toleranceHint` |
| الأزواج | `studio.quizzes.builder.spec.pairs` |
| اكتب كل طرف أمام ما يناسبه. تظهر الإجابات للمتعلّم بترتيب مخلوط. | `studio.quizzes.builder.spec.pairsHint` |
| الطرف | `studio.quizzes.builder.spec.left` |
| ما يناسبه | `studio.quizzes.builder.spec.right` |
| طرف الزوج {n} | `studio.quizzes.builder.spec.left_named` |
| ما يناسب طرف الزوج {n} | `studio.quizzes.builder.spec.right_named` |
| إضافة زوج | `studio.quizzes.builder.spec.addPair` |
| حذف الزوج {n} | `studio.quizzes.builder.spec.removePair` |
| العناصر بترتيبها الصحيح | `studio.quizzes.builder.spec.items` |
| اكتبها من الأول إلى الأخير. تظهر للمتعلّم مخلوطة ويرتبها هو. | `studio.quizzes.builder.spec.itemsHint` |
| العنصر {n} | `studio.quizzes.builder.spec.item` |
| تحريك العنصر {n} لأعلى | `studio.quizzes.builder.spec.itemUp` |
| تحريك العنصر {n} لأسفل | `studio.quizzes.builder.spec.itemDown` |
| إضافة عنصر | `studio.quizzes.builder.spec.addItem` |
| حذف العنصر {n} | `studio.quizzes.builder.spec.removeItem` |
| الفراغ {n} | `studio.quizzes.builder.spec.blank` |
| اكتب الجملة في نص السؤال، وضع ثلاث شرطات سفلية ___ مكان كل فراغ. مثال: عاصمة مصر ___ وعاصمة فرنسا ___. | `studio.quizzes.builder.spec.blanksHint` |
| تقرأ أنت إجابة هذا السؤال وتضع درجتها. تظهر الورقة في «بانتظار تصحيحك»، ولا يرى المتعلّم نتيجته قبل أن تصحّحها. | `studio.quizzes.builder.spec.byHand` |
| الملفات المقبولة | `studio.quizzes.builder.spec.kinds` |
| صور | `studio.quizzes.builder.spec.kind.IMAGE` |
| ملفات PDF | `studio.quizzes.builder.spec.kind.PDF` |
| تسجيلات صوتية | `studio.quizzes.builder.spec.kind.AUDIO` |
| عدد الملفات على الأكثر | `studio.quizzes.builder.spec.maxFiles` |
| حتى 15 ميغابايت للملف الواحد، وتُحسب من مساحة التخزين في باقتك. | `studio.quizzes.builder.spec.maxFilesHint` |
| نوع النشاط | `studio.quizzes.builder.kind.label` |
| اختبار | `studio.quizzes.builder.kind.QUIZ` |
| واجب | `studio.quizzes.builder.kind.ASSIGNMENT` |
| يجيب عنه المتعلّم في جلسة واحدة. | `studio.quizzes.builder.kind.hint.QUIZ` |
| يعمل عليه المتعلّم على مهل ويسلّمه قبل الموعد الذي تحدده. | `studio.quizzes.builder.kind.hint.ASSIGNMENT` |
| عدد مرات التسليم المسموح | `studio.quizzes.builder.kind.attempts` |
| اتركه فارغًا ليسلّمه المتعلّم كما يشاء. | `studio.quizzes.builder.kind.attemptsHint` |
| آخر موعد للتسليم | `studio.quizzes.builder.kind.deadline` |
| بعده لا يُقبل تسليم جديد، وتُسلَّم الورقة المفتوحة بما فيها. بتوقيت {zone}. | `studio.quizzes.builder.kind.deadlineHint` |
| من البنك | `studio.quizzes.builder.fromBank` |
| من ملف Excel | `studio.quizzes.builder.fromFile` |
| سهل | `studio.quizzes.builder.difficulty.EASY` |
| متوسط | `studio.quizzes.builder.difficulty.MEDIUM` |
| صعب | `studio.quizzes.builder.difficulty.HARD` |
| سحب عشوائي من البنك | `studio.quizzes.builder.draws.title` |
| غير مفعّل | `studio.quizzes.builder.draws.summary` |
| {count, plural, one {سؤال واحد يُسحب من البنك} two {سؤالان يُسحبان من البنك} few {# أسئلة تُسحب من البنك} many {# سؤالًا تُسحب من البنك} other {# سؤال تُسحب من البنك}} | `studio.quizzes.builder.draws.set` |
| في كل محاولة يُسحب للمتعلّم هذا العدد من أسئلة البنك عشوائيًا، فلا يتطابق اختباران. تأتي بعد الأسئلة المكتوبة في الاختبار. | `studio.quizzes.builder.draws.hint` |
| البنك فارغ. أضف إليه أسئلة أولًا. | `studio.quizzes.builder.draws.emptyBank` |
| التصنيف | `studio.quizzes.builder.draws.category` |
| الصعوبة | `studio.quizzes.builder.draws.difficulty` |
| أي مستوى | `studio.quizzes.builder.draws.anyDifficulty` |
| عدد الأسئلة | `studio.quizzes.builder.draws.take` |
| {count, plural, =0 {لا أسئلة متاحة} one {سؤال واحد متاح} two {سؤالان متاحان} few {# أسئلة متاحة} many {# سؤالًا متاحًا} other {# سؤال متاح}} | `studio.quizzes.builder.draws.available` |
| {count, plural, =0 {لا أسئلة متاحة الآن، فلن يُسحب شيء.} other {المتاح # فقط، ويُسحب الموجود.}} | `studio.quizzes.builder.draws.short` |
| حذف قاعدة السحب {n} | `studio.quizzes.builder.draws.remove` |
| إضافة قاعدة سحب | `studio.quizzes.builder.draws.add` |
| اكتب عدد الأسئلة رقمًا صحيحًا من 1 إلى 100. | `studio.quizzes.builder.draws.problem.take` |
| قاعدتان بنفس التصنيف والصعوبة. اجمعهما في قاعدة واحدة. | `studio.quizzes.builder.draws.problem.same` |

### الاستوديو: بنك الأسئلة والنسخ والاستيراد (117)

| النص | المفتاح |
|---|---|
| بنك الأسئلة | `studio.quizzes.bank.title` |
| أسئلة تكتبها مرة واحدة وتستعملها في أي اختبار. | `studio.quizzes.bank.subtitle` |
| {count, plural, one {سؤال واحد} two {سؤالان} few {{shown} أسئلة} many {{shown} سؤالًا} other {{shown} سؤال}} | `studio.quizzes.bank.count` |
| سؤال جديد | `studio.quizzes.bank.add` |
| استيراد من Excel | `studio.quizzes.bank.importAction` |
| البحث في بنك الأسئلة | `studio.quizzes.bank.search` |
| نص السؤال | `studio.quizzes.bank.searchPlaceholder` |
| كل التصنيفات | `studio.quizzes.bank.allCategories` |
| بلا تصنيف | `studio.quizzes.bank.noCategory` |
| التصنيف | `studio.quizzes.bank.category` |
| اختر تصنيفًا أو اكتب اسمًا جديدًا، مثل اسم الدرس أو الموضوع. | `studio.quizzes.bank.categoryHint` |
| اختياري | `studio.quizzes.bank.optional` |
| الصعوبة | `studio.quizzes.bank.difficultyLabel` |
| كل المستويات | `studio.quizzes.bank.anyDifficulty` |
| غير محدّدة | `studio.quizzes.bank.noDifficulty` |
| البنك فارغ | `studio.quizzes.bank.empty` |
| اكتب أسئلتك هنا أو استوردها من ملف Excel، ثم أضفها إلى أي اختبار أو اجعل الاختبار يسحب منها عشوائيًا. | `studio.quizzes.bank.emptyHint` |
| تعذّر تحميل بنك الأسئلة. | `studio.quizzes.bank.failed` |
| لا أسئلة تطابق البحث. | `studio.quizzes.bank.noMatch` |
| عرض المزيد | `studio.quizzes.bank.more` |
| تعديل | `studio.quizzes.bank.edit` |
| تعديل السؤال: {title} | `studio.quizzes.bank.editNamed` |
| خيارات السؤال: {title} | `studio.quizzes.bank.menu` |
| حذف | `studio.quizzes.bank.delete` |
| حذف هذا السؤال من البنك؟ | `studio.quizzes.bank.deleteTitle` |
| الاختبارات التي نُسخ إليها تحتفظ بنسختها، ونتائج من أجاب عنه تبقى. لن يُسحب في أي محاولة جديدة. | `studio.quizzes.bank.deleteBody` |
| حُذف السؤال. | `studio.quizzes.bank.deleted` |
| حُفظ السؤال. | `studio.quizzes.bank.saved` |
| أُضيف السؤال إلى البنك. | `studio.quizzes.bank.added` |
| تغيير اسم التصنيف | `studio.quizzes.bank.renameCategory` |
| اسم التصنيف | `studio.quizzes.bank.renameLabel` |
| إن كتبت اسم تصنيف موجود، تنتقل أسئلة هذا التصنيف إليه. | `studio.quizzes.bank.renameHint` |
| حفظ | `studio.quizzes.bank.renameSave` |
| تغيّر اسم التصنيف. | `studio.quizzes.bank.renamed` |
| سؤال جديد في البنك | `studio.quizzes.bank.newTitle` |
| تعديل سؤال في البنك | `studio.quizzes.bank.editTitle` |
| إضافة أسئلة من البنك | `studio.quizzes.bank.pick.title` |
| تُضاف نسخة من كل سؤال تختاره، فتعديلها هنا لا يغيّر البنك. | `studio.quizzes.bank.pick.hint` |
| {count, plural, =0 {اختر أسئلة} one {إضافة سؤال واحد} two {إضافة سؤالين} few {إضافة # أسئلة} many {إضافة # سؤالًا} other {إضافة # سؤال}} | `studio.quizzes.bank.pick.submit` |
| اكتب أسئلتك في بنك الأسئلة أولًا، ثم عُد لتختار منها. | `studio.quizzes.bank.pick.emptyHint` |
| استيراد أسئلة من Excel | `studio.quizzes.bank.import.title` |
| اختر ملف Excel أو CSV | `studio.quizzes.bank.import.format` |
| سؤال في كل صف: عمود لنص السؤال، وعمود للإجابات، وعمود للإجابة الصحيحة. لن يُضاف شيء قبل أن تراجع القائمة. | `studio.quizzes.bank.import.formatHint` |
| نموذج بأمثلة | `studio.quizzes.bank.import.template` |
| اختيار ملف | `studio.quizzes.bank.import.choose` |
| ملف آخر | `studio.quizzes.bank.import.another` |
| جارٍ قراءة الملف… | `studio.quizzes.bank.import.reading` |
| جارٍ الإضافة… | `studio.quizzes.bank.import.saving` |
| صفوف الملف | `studio.quizzes.bank.import.rows` |
| الصف {line} | `studio.quizzes.bank.import.line` |
| نفس سؤال الصف {line} | `studio.quizzes.bank.import.sameAs` |
| موجود في البنك، ولن يُضاف مرة أخرى. | `studio.quizzes.bank.import.existingHint` |
| موجود في البنك أيضًا، ويُضاف إلى هذا الاختبار. | `studio.quizzes.bank.import.existingHintQuiz` |
| {count, plural, =0 {لا صفوف جاهزة} one {إضافة سؤال واحد} two {إضافة سؤالين} few {إضافة # أسئلة} many {إضافة # سؤالًا} other {إضافة # سؤال}} | `studio.quizzes.bank.import.submit` |
| {count, plural, =0 {لا صفوف جاهزة} one {إضافة سؤال واحد} two {إضافة سؤالين} few {إضافة # أسئلة} many {إضافة # سؤالًا} other {إضافة # سؤال}} | `studio.quizzes.bank.import.submitQuiz` |
| تُضاف الصفوف الجاهزة إلى بنك الأسئلة. الصفوف المكررة والخطأ والموجودة في البنك لا تُضاف. | `studio.quizzes.bank.import.note` |
| تُضاف الصفوف الجاهزة إلى هذا الاختبار وحده، ولا تُحفظ في البنك. الصفوف المكررة والخطأ لا تُضاف. | `studio.quizzes.bank.import.noteQuiz` |
| {count, plural, one {أُضيف سؤال واحد إلى البنك.} two {أُضيف سؤالان إلى البنك.} few {أُضيفت # أسئلة إلى البنك.} many {أُضيف # سؤالًا إلى البنك.} other {أُضيف # سؤال إلى البنك.}} | `studio.quizzes.bank.import.done` |
| الأسئلة | `studio.quizzes.bank.import.sheet` |
| الكل | `studio.quizzes.bank.import.state.all` |
| جاهز | `studio.quizzes.bank.import.state.good` |
| في البنك | `studio.quizzes.bank.import.state.existing` |
| مكرر | `studio.quizzes.bank.import.state.duplicate` |
| خطأ | `studio.quizzes.bank.import.state.error` |
| نص السؤال فارغ. | `studio.quizzes.bank.import.reason.prompt_missing` |
| نوع السؤال غير معروف. | `studio.quizzes.bank.import.reason.type_unknown` |
| اكتب إجابتين على الأقل. | `studio.quizzes.bank.import.reason.answers_few` |
| عدد الإجابات أكبر من المسموح. | `studio.quizzes.bank.import.reason.answers_many` |
| الإجابة الصحيحة غير مكتوبة. | `studio.quizzes.bank.import.reason.correct_missing` |
| الإجابة الصحيحة ليست من الإجابات المكتوبة. | `studio.quizzes.bank.import.reason.correct_unknown` |
| اكتب النقاط رقمًا صحيحًا من 1 إلى 100. | `studio.quizzes.bank.import.reason.points_invalid` |
| اكتب الصعوبة: سهل أو متوسط أو صعب. | `studio.quizzes.bank.import.reason.difficulty_unknown` |
| عدد الإجابات لا يساوي عدد الفراغات في السؤال. | `studio.quizzes.bank.import.reason.blanks_mismatch` |
| اكتب كل زوج هكذا: الطرف = مقابله. | `studio.quizzes.bank.import.reason.pairs_invalid` |
| اكتب عنصرين مختلفين على الأقل. | `studio.quizzes.bank.import.reason.items_few` |
| في هذا الصف نص أطول من المسموح. | `studio.quizzes.bank.import.reason.too_long` |
| الملف فارغ. | `studio.quizzes.bank.import.error.empty` |
| تعذّرت قراءة الملف. احفظه بصيغة xlsx أو csv وحاول مرة أخرى. | `studio.quizzes.bank.import.error.unreadable` |
| في الملف أكثر من {max} صف. قسّمه على أكثر من ملف. | `studio.quizzes.bank.import.error.tooLong` |
| السؤال | `studio.quizzes.bank.import.column.prompt` |
| النوع | `studio.quizzes.bank.import.column.type` |
| الإجابات | `studio.quizzes.bank.import.column.answers` |
| الإجابة الصحيحة | `studio.quizzes.bank.import.column.correct` |
| النقاط | `studio.quizzes.bank.import.column.points` |
| الشرح | `studio.quizzes.bank.import.column.explanation` |
| التصنيف | `studio.quizzes.bank.import.column.category` |
| الصعوبة | `studio.quizzes.bank.import.column.difficulty` |
| ما عاصمة مصر؟ | `studio.quizzes.bank.import.sample.single` |
| القاهرة \| الإسكندرية \| أسوان | `studio.quizzes.bank.import.sample.singleAnswers` |
| القاهرة | `studio.quizzes.bank.import.sample.singleRight` |
| القاهرة عاصمة مصر منذ أكثر من ألف عام. | `studio.quizzes.bank.import.sample.explanation` |
| أمثلة | `studio.quizzes.bank.import.sample.category` |
| أي هذه الأعداد أولي؟ | `studio.quizzes.bank.import.sample.multiple` |
| الشمس نجم. | `studio.quizzes.bank.import.sample.trueFalse` |
| ما أكبر كواكب المجموعة الشمسية؟ | `studio.quizzes.bank.import.sample.text` |
| المشتري | `studio.quizzes.bank.import.sample.textRight` |
| يغلي الماء عند ___ درجة مئوية ويتجمد عند ___. | `studio.quizzes.bank.import.sample.blanks` |
| اكتب فقرة قصيرة عن أهمية القراءة. | `studio.quizzes.bank.import.sample.long` |
| حفظ السؤال | `studio.quizzes.bank.save` |
| نسخ إلى دورة أخرى | `studio.quizzes.copy.course.action` |
| نسخ الاختبار إلى دورة | `studio.quizzes.copy.course.title` |
| تُنشأ نسخة مستقلة بأسئلتها وإعداداتها في درس جديد آخر الدورة. مواعيد الفتح والإغلاق لا تُنسخ، والنتائج تبقى مع الأصل. | `studio.quizzes.copy.course.hint` |
| الدورة | `studio.quizzes.copy.course.course` |
| اختر دورة | `studio.quizzes.copy.course.pick` |
| نسخ | `studio.quizzes.copy.course.submit` |
| نُسخ الاختبار إلى {course}. | `studio.quizzes.copy.course.done` |
| تعذّر تحميل الدورات. | `studio.quizzes.copy.course.coursesFailed` |
| لا دورات بعد. | `studio.quizzes.copy.course.noCourses` |
| نسخ الأسئلة إلى البنك | `studio.quizzes.copy.bank.action` |
| نسخ أسئلة الاختبار إلى البنك | `studio.quizzes.copy.bank.title` |
| تُضاف نسخة من كل سؤال إلى بنك الأسئلة. السؤال الموجود في البنك بالنص نفسه لا يُضاف مرة أخرى. | `studio.quizzes.copy.bank.hint` |
| التصنيف | `studio.quizzes.copy.bank.category` |
| يُوضع على كل الأسئلة المنسوخة. | `studio.quizzes.copy.bank.categoryHint` |
| اختياري | `studio.quizzes.copy.bank.optional` |
| نسخ | `studio.quizzes.copy.bank.submit` |
| {added, plural, one {أُضيف سؤال واحد إلى البنك} two {أُضيف سؤالان إلى البنك} few {أُضيفت # أسئلة إلى البنك} many {أُضيف # سؤالًا إلى البنك} other {أُضيف # سؤال إلى البنك}}{skipped, plural, =0 {.} other {، و# موجود فيه من قبل.}} | `studio.quizzes.copy.bank.done` |
| كل أسئلة هذا الاختبار موجودة في البنك. | `studio.quizzes.copy.bank.nothing` |

### الاستوديو: أوراق المتعلّمين والتصحيح (59)

| النص | المفتاح |
|---|---|
| بعض الأسئلة أُضيف بعد محاولات سابقة، لذلك تُحسب نسبة كل سؤال ممن ظهر له فقط. | `studio.quizzes.rewritten` (تغيّر) |
| تعذّر تجهيز الملف. حاول مرة أخرى. | `studio.quizzes.file.failed` |
| في الملف أحدث 10,000 محاولة فقط. | `studio.quizzes.file.cut` |
| عرض الورقة | `studio.quizzes.paper.open` |
| عرض ورقة {name} | `studio.quizzes.paper.openNamed` |
| بداية الحل | `studio.quizzes.paper.startedAt` |
| تعذّر فتح الورقة. | `studio.quizzes.paper.failed` |
| سُلِّمت في {date} | `studio.quizzes.paper.submittedOn` |
| المحاولات: {used} من {max} | `studio.quizzes.paper.tries` |
| المحاولات: {used} بلا حد | `studio.quizzes.paper.triesNoLimit` |
| منح محاولة إضافية | `studio.quizzes.paper.give` |
| مُنح محاولة إضافية. | `studio.quizzes.paper.given` |
| تعذّر منح المحاولة. حاول مرة أخرى. | `studio.quizzes.paper.giveFailed` |
| حذف المحاولة | `studio.quizzes.paper.delete` |
| تُحذف هذه الورقة ودرجتها، وتعود المحاولة إلى المتعلّم. يبقى الدرس مكتملًا إن كان قد اكتمل بها، وتبقى الشهادة إن صدرت. لا يمكن التراجع عن الحذف. | `studio.quizzes.paper.deleteWarning` |
| تعذّر حذف المحاولة. حاول مرة أخرى. | `studio.quizzes.paper.deleteFailed` |
| حُذفت المحاولة. | `studio.quizzes.paper.deleted` |
| سُلِّمت هذه المحاولة قبل أن يبدأ الموقع في حفظ الأوراق، فبقيت درجتها فقط. | `studio.quizzes.paper.notKept` |
| لم يُجب عنه | `studio.quizzes.paper.unanswered` |
| {earned} من {points} | `studio.quizzes.paper.earned` |
| إجابته صحيحة | `studio.quizzes.paper.chosenRight` |
| إجابته | `studio.quizzes.paper.chosenWrong` |
| الإجابة الصحيحة | `studio.quizzes.paper.correct` |
| انتهى الوقت | `studio.quizzes.paper.timedOut` |
| {count, plural, one {استغرقت دقيقة واحدة} two {استغرقت دقيقتين} few {استغرقت # دقائق} many {استغرقت # دقيقة} other {استغرقت # دقيقة}} | `studio.quizzes.paper.took` |
| موعد إغلاق الاختبار مرّ، فلن يستطيع المتعلّم بدء محاولته حتى تمدّ الموعد من تعديل الأسئلة. | `studio.quizzes.paper.givenClosed` |
| إجابته: | `studio.quizzes.paper.theirs` |
| الصحيح: | `studio.quizzes.paper.rightIs` |
| (بفارق {n} على الأكثر) | `studio.quizzes.paper.margin` |
| تركه فارغًا | `studio.quizzes.paper.leftEmpty` |
| الموضع {n} | `studio.quizzes.paper.place` |
| إجابة خاطئة | `studio.quizzes.paper.partWrong` |
| فتح | `studio.quizzes.paper.files.open` |
| فتح {name} | `studio.quizzes.paper.files.openNamed` |
| إعادة المحاولة | `studio.quizzes.paper.files.again` |
| تعذّر فتح الملف. | `studio.quizzes.paper.files.failed` |
| {count, plural, one {اكتب درجة الإجابة ثم احفظ. تصل النتيجة إلى المتعلّم برسالة على بريده.} two {اكتب درجة الإجابتين ثم احفظ. تصل النتيجة إلى المتعلّم برسالة على بريده.} few {اكتب درجات # إجابات ثم احفظ. تصل النتيجة إلى المتعلّم برسالة على بريده.} many {اكتب درجات # إجابة ثم احفظ. تصل النتيجة إلى المتعلّم برسالة على بريده.} other {اكتب درجات # إجابة ثم احفظ. تصل النتيجة إلى المتعلّم برسالة على بريده.}} | `studio.quizzes.paper.marks.hint` |
| {points, plural, one {بلا درجة بعد، من نقطة} two {بلا درجة بعد، من نقطتين} few {بلا درجة بعد، من # نقاط} many {بلا درجة بعد، من # نقطة} other {بلا درجة بعد، من # نقطة}} | `studio.quizzes.paper.marks.none` |
| الدرجة من {points} | `studio.quizzes.paper.marks.points` |
| ملاحظة للمتعلّم | `studio.quizzes.paper.marks.comment` |
| اختيارية، وتظهر له مع الدرجة | `studio.quizzes.paper.marks.commentPlaceholder` |
| اكتب درجة من 0 إلى {points}، بمنزلتين عشريتين على الأكثر. | `studio.quizzes.paper.marks.missing` |
| حفظ الدرجات وإرسال النتيجة | `studio.quizzes.paper.marks.save` |
| حفظ التعديل | `studio.quizzes.paper.marks.saveChange` |
| تعديل الدرجات | `studio.quizzes.paper.marks.change` |
| حُفظت الدرجات، وظهرت النتيجة للمتعلّم. | `studio.quizzes.paper.marks.saved` |
| تعذّر حفظ الدرجات. حاول مرة أخرى. | `studio.quizzes.paper.marks.failed` |
| الورقة التالية | `studio.quizzes.paper.marks.next` |
| بانتظار تصحيحك | `studio.quizzes.waiting.title` |
| بانتظار التصحيح | `studio.quizzes.waiting.chip` |
| تصحيح ورقة {name} في {title} | `studio.quizzes.waiting.open` |
| {count, plural, one {إجابة واحدة للتصحيح} two {إجابتان للتصحيح} few {# إجابات للتصحيح} many {# إجابة للتصحيح} other {# إجابة للتصحيح}} | `studio.quizzes.waiting.toMark` |
| {count, plural, one {منها واحدة بانتظار التصحيح} two {منها اثنتان بانتظار التصحيح} few {منها # بانتظار التصحيح} many {منها # بانتظار التصحيح} other {منها # بانتظار التصحيح}} | `studio.quizzes.waiting.ofThem` |
| عرض الكل ({count}) | `studio.quizzes.waiting.showAll` |
| هذه أقدم {shown} ورقة، وتظهر بقيتها كلما صحّحت منها. | `studio.quizzes.waiting.oldest` |
| {count, plural, one {ورقة واحدة بانتظار تصحيحك، ولم تدخل في نسبة النجاح.} two {ورقتان بانتظار تصحيحك، ولم تدخلا في نسبة النجاح.} few {# أوراق بانتظار تصحيحك، ولم تدخل في نسبة النجاح.} many {# ورقة بانتظار تصحيحك، ولم تدخل في نسبة النجاح.} other {# ورقة بانتظار تصحيحك، ولم تدخل في نسبة النجاح.}} | `studio.quizzes.waiting.inFigures` |
| {count, plural, one {متوسط الدرجة من إجابة واحدة} two {متوسط الدرجة من إجابتين} few {متوسط الدرجة من # إجابات} many {متوسط الدرجة من # إجابة} other {متوسط الدرجة من # إجابة}} | `studio.quizzes.averageShare` |
| من بنك الأسئلة | `studio.quizzes.fromBank` |
| {count, plural, one {منها سؤال من البنك} two {منها سؤالان من البنك} few {منها # أسئلة من البنك} many {منها # سؤالًا من البنك} other {منها # سؤال من البنك}} | `studio.quizzes.drawnOfThem` |

### الاستوديو: سجل الشهادات (71)

| النص | المفتاح |
|---|---|
| الشهادات | `studio.certificates.register.title` |
| كل شهادة صدرت لمتعلّميك. | `studio.certificates.register.subtitle` |
| شكل الشهادات | `studio.certificates.register.design` |
| البحث في الشهادات | `studio.certificates.register.search` |
| الاسم أو البريد أو رقم الشهادة | `studio.certificates.register.searchPlaceholder` |
| كل الدورات | `studio.certificates.register.allCourses` |
| الكل | `studio.certificates.register.status.all` |
| سارية | `studio.certificates.register.status.VALID` |
| ملغاة | `studio.certificates.register.status.REVOKED` |
| رقم الشهادة | `studio.certificates.register.column.serial` |
| المتعلّم | `studio.certificates.register.column.learner` |
| البريد | `studio.certificates.register.column.email` |
| الدورة | `studio.certificates.register.column.course` |
| تاريخ الإصدار | `studio.certificates.register.column.issued` |
| الحالة | `studio.certificates.register.column.status` |
| تاريخ الإلغاء | `studio.certificates.register.column.revoked` |
| سبب الإلغاء | `studio.certificates.register.column.reason` |
| رابط التحقق | `studio.certificates.register.column.link` |
| فتح شهادة {name} في {course} | `studio.certificates.register.openOne` |
| شهادة {name} | `studio.certificates.register.one` |
| اختيار شهادة {name} في {course} | `studio.certificates.register.pick` |
| اختيار كل الشهادات الظاهرة | `studio.certificates.register.pickAll` |
| {count, plural, one {اخترت شهادة واحدة} two {اخترت شهادتين} few {اخترت # شهادات} many {اخترت # شهادة} other {اخترت # شهادة}} | `studio.certificates.register.picked` |
| الملف الواحد يتسع لـ{max} شهادة. | `studio.certificates.register.pickedFull` |
| إلغاء الاختيار | `studio.certificates.register.unpick` |
| تحميل PDF | `studio.certificates.register.pdf.one` |
| تحميلها في ملف PDF واحد | `studio.certificates.register.pdf.several` |
| جارٍ تجهيز الملف… | `studio.certificates.register.pdf.making` |
| جارٍ تجهيز الشهادة {done} من {total} | `studio.certificates.register.pdf.progress` |
| إيقاف | `studio.certificates.register.pdf.stop` |
| {count, plural, one {نُزّل ملف فيه شهادة واحدة.} two {نُزّل ملف فيه شهادتان.} few {نُزّل ملف فيه # شهادات.} many {نُزّل ملف فيه # شهادة.} other {نُزّل ملف فيه # شهادة.}} | `studio.certificates.register.pdf.saved` |
| تعذّر تجهيز ملف PDF. حاول مرة أخرى. | `studio.certificates.register.pdf.failed` |
| تعذّر تجهيز ملف Excel. حاول مرة أخرى. | `studio.certificates.register.exportFailed` |
| تعذّر تحميل الشهادات. | `studio.certificates.register.failed` |
| تعذّر عرض الشهادة. | `studio.certificates.register.drawFailed` |
| حاول مرة أخرى | `studio.certificates.register.retry` |
| لم تصدر أي شهادة بعد | `studio.certificates.register.empty` |
| تصدر شهادة المتعلّم تلقائيًا عندما ينهي دورته، وتظهر هنا. | `studio.certificates.register.emptyHint` |
| لا شهادات بهذه الحالة | `studio.certificates.register.emptyTab` |
| يظهر {shown} من {total} | `studio.certificates.register.shown` |
| عرض المزيد | `studio.certificates.register.more` |
| أُلغيت هذه الشهادة في {date}. | `studio.certificates.register.revokedOn` |
| إرجاع الشهادة | `studio.certificates.register.restore` |
| تصحيح الاسم | `studio.certificates.register.rename.open` |
| الاسم على الشهادة | `studio.certificates.register.rename.label` |
| يتغيّر على هذه الشهادة وصفحة التحقق منها، ويبقى رقمها كما هو. لا يتغيّر اسم المتعلّم في حسابه. | `studio.certificates.register.rename.hint` |
| حفظ الاسم | `studio.certificates.register.rename.save` |
| إلغاء الشهادة | `studio.certificates.register.revoke.open` |
| لن يستطيع المتعلّم فتحها أو تحميلها، وستقول صفحة التحقق إنها ملغاة. لن تصدر له شهادة أخرى عن هذه الدورة، ويمكنك إرجاعها في أي وقت. | `studio.certificates.register.revoke.effect` |
| سبب الإلغاء | `studio.certificates.register.revoke.reason` |
| يبقى لك وحدك، ولا يظهر للمتعلّم ولا في صفحة التحقق. | `studio.certificates.register.revoke.reasonHint` |
| إلغاء الشهادة | `studio.certificates.register.revoke.confirm` |
| إصدار شهادة | `studio.certificates.register.issue.open` |
| إصدار شهادة | `studio.certificates.register.issue.title` |
| لمتعلّم في الدورة ليست له شهادة عنها. تصدر بشكل شهاداتك الحالي، وتصله رسالة بها. | `studio.certificates.register.issue.hint` |
| اختر الدورة | `studio.certificates.register.issue.chooseCourse` |
| الاسم أو البريد | `studio.certificates.register.issue.searchPlaceholder` |
| كل من في هذه الدورة له شهادة، أو لم ينضم إليها أحد بعد. | `studio.certificates.register.issue.nobody` |
| لا متعلّم بهذا الاسم ينتظر شهادة. | `studio.certificates.register.issue.noMatch` |
| دروس الدورة لم تكتمل بعد عند <name></name>، وستصدر الشهادة رغم ذلك. | `studio.certificates.register.issue.unfinished` |
| إصدار الشهادة | `studio.certificates.register.issue.submit` |
| صدرت شهادة {name}، وفي الطريق رسالة بها. | `studio.certificates.register.done.issued` |
| صُحّح الاسم على الشهادة: {name}. | `studio.certificates.register.done.renamed` |
| أُلغيت شهادة {name}. | `studio.certificates.register.done.revoked` |
| عادت شهادة {name} سارية. | `studio.certificates.register.done.restored` |
| تعذّر تنفيذ الطلب. حاول مرة أخرى. | `studio.certificates.register.actionFailed` |
| لهذا المتعلّم شهادة عن هذه الدورة بالفعل. | `studio.certificates.register.refused.certificate_exists` |
| كانت لهذا المتعلّم شهادة وأُلغيت. افتحها من «ملغاة» وأرجعها. | `studio.certificates.register.refused.certificate_revoked` |
| هذا المتعلّم لم يعد في الدورة. | `studio.certificates.register.refused.not_enrolled` |
| رجوع | `studio.certificates.register.back` |
| نسخ رابط التحقق | `studio.certificates.register.copyLink` |

### الاستوديو: شكل الشهادات (87)

| النص | المفتاح |
|---|---|
| أعمال | `certificates.designs.aamal.name` |
| أعمدة نمو صاعدة على حافة الشهادة | `certificates.designs.aamal.hint` |
| تقنية | `certificates.designs.taqniya.name` |
| دائرة إلكترونية رمز التحقق شريحتها | `certificates.designs.taqniya.hint` |
| إبداعي | `certificates.designs.ibdaa.name` |
| أشكال هندسية ملوّنة على حافتين | `certificates.designs.ibdaa.hint` |
| رسمي | `certificates.designs.wathiqa.name` |
| إطار محفور وإكليل حول رمز التحقق | `certificates.designs.wathiqa.hint` |
| بسيط | `certificates.designs.itmam.name` |
| كلمات واضحة وحلقة تقدّم مكتملة | `certificates.designs.itmam.hint` |
| لغات | `certificates.designs.lughat.name` |
| ظرف بريد جوي بطابع وختم | `certificates.designs.lughat.hint` |
| شكل الشهادات | `studio.certificates.title` |
| شكل شهادة كل دورة، ومن يحصل عليها. | `studio.certificates.subtitle` |
| تعذّر تحميل إعدادات الشهادات. | `studio.certificates.loadFailed` |
| لديك تغييرات غير محفوظة | `studio.certificates.unsaved` |
| حفظ التغييرات | `studio.certificates.save` |
| جارٍ الحفظ… | `studio.certificates.saving` |
| حُفظت إعدادات الشهادات. | `studio.certificates.saved` |
| تعذّر حفظ التغييرات. حاول مرة أخرى. | `studio.certificates.saveFailed` |
| تراجع | `studio.certificates.discard` |
| سارة أحمد | `studio.certificates.sample.learner` |
| اسم الدورة | `studio.certificates.sample.course` |
| لغة الشهادة | `studio.certificates.language.label` |
| العربية | `studio.certificates.language.ar` |
| الإنجليزية | `studio.certificates.language.en` |
| لأي دورة؟ | `studio.certificates.scope.title` |
| الدورة | `studio.certificates.scope.label` |
| كل الدورات | `studio.certificates.scope.site` |
| يسري على كل دورة لم تختر لها إعدادًا خاصًا. | `studio.certificates.scope.siteHint` |
| منح شهادة عند إتمام الدورة | `studio.certificates.scope.give` |
| تصدر الشهادة تلقائيًا للمتعلّم فور إنهاء كل الدروس. | `studio.certificates.scope.giveHint` |
| لن تصدر شهادات جديدة، ولن يَعِد موقعك بشهادة. الشهادات الصادرة تبقى لأصحابها. | `studio.certificates.scope.stoppedHint` |
| شهادة هذه الدورة | `studio.certificates.scope.modeLabel` |
| مثل كل الدورات | `studio.certificates.scope.likeSite` |
| شهادة خاصة | `studio.certificates.scope.own` |
| بدون شهادة | `studio.certificates.scope.off` |
| تُطبع بإعداد «كل الدورات»، وتتغيّر معه. | `studio.certificates.scope.followsHint` |
| إعداد «كل الدورات» لا يمنح شهادات الآن، فهذه الدورة بلا شهادة. | `studio.certificates.scope.followsStoppedHint` |
| لهذه الدورة تصميمها ونصّها وشروطها، ولا تتغيّر إذا غيّرت «كل الدورات». | `studio.certificates.scope.ownHint` |
| لا تصدر شهادة لهذه الدورة، ولا تُذكر في صفحتها. الشهادات الصادرة تبقى لأصحابها. | `studio.certificates.scope.offHint` |
| المعاينة | `studio.certificates.preview.title` |
| هكذا يراها المتعلّم ويحمّلها. لغة الشهادة هي لغة الموقع التي يستخدمها. | `studio.certificates.preview.hint` |
| لا تصدر شهادة هنا. | `studio.certificates.preview.none` |
| التصميم | `studio.certificates.design.title` |
| استخدم لون موقعي | `studio.certificates.color.site` |
| يتغيّر لون الشهادة مع لون موقعك. | `studio.certificates.color.siteHint` |
| لون الشهادة | `studio.certificates.color.label` |
| خلفية هذا التصميم داكنة، فالألوان الفاتحة أوضح عليها. | `studio.certificates.color.darkHint` |
| نص الشهادة | `studio.certificates.text.title` |
| كل خانة تتركها فارغة يُطبع مكانها النص الجاهز الظاهر فيها. اكتب كل لغة على حدة. | `studio.certificates.text.hint` |
| العنوان | `studio.certificates.text.heading` |
| السطر الذي يسبق اسم المتعلّم | `studio.certificates.text.presentation` |
| نص الشهادة | `studio.certificates.text.body` |
| سطران أو ثلاثة هي الأنسب. يحلّ اسم الدورة محل '{course}'. | `studio.certificates.text.bodyHint` |
| أضف اسم الدورة | `studio.certificates.text.addCourse` |
| عدّل على النص الجاهز | `studio.certificates.text.startFromReady` |
| التوقيعات | `studio.certificates.signatures.title` |
| اسم الموقّع | `studio.certificates.signatures.name` |
| صفته | `studio.certificates.signatures.role` |
| صورة التوقيع | `studio.certificates.signatures.picture` |
| اختيارية. الأنسب صورة PNG بخلفية شفافة، أو توقيع على ورقة بيضاء. | `studio.certificates.signatures.pictureHint` |
| التوقيع الثاني | `studio.certificates.signatures.second` |
| اسم الموقّع الثاني | `studio.certificates.signatures.name2` |
| صفة الموقّع الثاني | `studio.certificates.signatures.role2` |
| صورة التوقيع الثاني | `studio.certificates.signatures.picture2` |
| اختيارية. مع توقيعين ينتقل التاريخ إلى السطر الصغير أسفل الشهادة في أغلب التصميمات. | `studio.certificates.signatures.secondHint` |
| أضف توقيعًا ثانيًا | `studio.certificates.signatures.addSecond` |
| إزالة | `studio.certificates.signatures.removeSecond` |
| الشعار | `studio.certificates.logo.title` |
| اطبع الشعار على الشهادة | `studio.certificates.logo.show` |
| صورة الشعار | `studio.certificates.logo.picture` |
| يُطبع شعار موقعك. ارفع صورة هنا إذا أردت شعارًا مختلفًا للشهادة. | `studio.certificates.logo.siteHint` |
| يُطبع هذا الشعار بدل شعار موقعك. | `studio.certificates.logo.ownHint` |
| لا يوجد شعار لموقعك بعد. ارفع صورته هنا. | `studio.certificates.logo.missingHint` |
| تعذّرت قراءة شعار موقعك من رابطه، فلن يظهر على الشهادة. ارفع صورته من خانة الشعار. | `studio.certificates.logo.unreadable` |
| رفع صورة | `studio.certificates.picture.upload` |
| تغيير الصورة | `studio.certificates.picture.replace` |
| رفع: {label} | `studio.certificates.picture.uploadNamed` |
| تغيير: {label} | `studio.certificates.picture.replaceNamed` |
| إزالة: {label} | `studio.certificates.picture.remove` |
| من يحصل على الشهادة | `studio.certificates.terms.title` |
| من أنهى كل دروس الدورة واجتاز كل اختباراتها. | `studio.certificates.terms.always` |
| اشترط متوسطًا في الاختبارات | `studio.certificates.terms.average` |
| يُحسب من أفضل نتيجة للمتعلّم في كل اختبار. لا يؤثر على دورة بلا اختبارات. | `studio.certificates.terms.averageHint` |
| أقل متوسط (%) | `studio.certificates.terms.percent` |
| خلفية هذا التصميم داكنة، فيُفتَّح لونك عند طباعته حتى يبقى الكلام واضحًا. | `studio.certificates.darkHint` |

### الباقي (10)

| النص | المفتاح |
|---|---|
| محاولة في اختبار | `clients.deleted.action.quiz_attempt_delete` |
| منح محاولة إضافية في اختبار | `adminLms.action.quiz_extra_attempt` |
| حذف محاولة في اختبار | `adminLms.action.quiz_attempt_delete` |
| تصحيح ورقة في اختبار | `adminLms.action.quiz_attempt_mark` |
| {count, plural, one {ورقة واحدة تنتظر تصحيحك} two {ورقتان تنتظران تصحيحك} few {{shown} أوراق تنتظر تصحيحك} many {{shown} ورقة تنتظر تصحيحك} other {{shown} ورقة تنتظر تصحيحك}} | `lms.attention.papers` |
| صحّح الأوراق | `lms.attention.papersAction` |
| {count, plural, one {ورقة واحدة بانتظار التصحيح} two {ورقتان بانتظار التصحيح} few {# أوراق بانتظار التصحيح} many {# ورقة بانتظار التصحيح} other {# ورقة بانتظار التصحيح}} | `studio.nav.papersWaiting` |
| الشهادات | `studio.nav.lmsCertificates` |
| اختباراته | `studio.learners.quizzes.title` |
| عرض ورقة {title}، {date} | `studio.learners.quizzes.openNamed` |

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
