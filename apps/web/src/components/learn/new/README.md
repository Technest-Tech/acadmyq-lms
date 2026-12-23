# The learner site's new look

The public site of a **course platform** account (the trainer's own site at `/learn/{academy}`).
Every other client's site keeps the classic look, pixel for pixel.

## Who gets it

The API decides: `look: "new" | "classic"` in the public site payload (`SiteController`, from
`LmsSite::ownsRoot`). It survives a lapsed plan. An older API sends nothing, which means classic.

In the web app, ask `useLearnLook()` (`../context.tsx`), and only where a page picks its drawing.

## One brain, two drawings

What a page knows and does is a hook next door in `../`; the classic file and the new one only draw
the answer. Change a rule in the hook, never in a drawing.

| Page or piece | The rules | Classic | New |
| --- | --- | --- | --- |
| Home | `use-site-home.ts`, `site-copy.ts` | `home-screen.tsx` | `home.tsx`, `sections.tsx` |
| Catalogue | `use-catalogue.ts` | `courses/page.tsx` | `catalogue.tsx` |
| Course page | `use-course-page.ts`, `storefront.tsx` | `c/[slug]/course-screen.tsx` | `course.tsx` |
| Checkout, course or book | `use-checkout.ts` | `checkout-screen.tsx` | `checkout.tsx`, `pay.tsx` |
| Orders, one order | `use-orders.ts`, `use-order.ts` | `orders/` | `orders.tsx`, `order.tsx` |
| The library | `use-library.ts` | `me/page.tsx` | `library.tsx` |
| The player | `use-player.ts`, `use-quiz.ts` | `watch/[slug]/page.tsx`, `quiz-runner.tsx` | `player.tsx`, `lesson.tsx`, `quiz.tsx` |
| Books, one book | `use-books.ts` | `books/`, `b/[slug]/` | `books.tsx`, `book-card.tsx` |
| Blog, one article | `use-share-post.ts` | `blog/`, `blog-bits.tsx` | `blog.tsx` |
| Booking form | `use-booking.ts` | `booking-screen.tsx` | `booking.tsx` |
| Certificate | `use-certificate.ts`, `certificate-bits.tsx` | `certificate/[slug]/` | `certificate.tsx` |
| Contact | `use-contact.ts` | `contact/page.tsx` | `contact.tsx` |
| Policies | the page itself | `legal/[doc]/page.tsx` | `legal.tsx` |
| Forgotten password | `use-password-reset.ts` | `forgot-password/`, `reset-password/` | `password.tsx` |
| Header, footer | hooks in `site-chrome.tsx` | `site-chrome.tsx` | `chrome.tsx`, `menu.tsx`, `nav.ts` |
| Forms and windows | `auth-forms.tsx`, `site-modal.tsx` | same files | same files, `useFormClasses()` |

About and FAQ are built from `../sections.tsx`, whose pieces hand over to this folder by themselves.

- **The lesson** (`lesson-content.tsx`, `youtube-player.tsx`) is one file for both looks: what plays,
  what is saved and which control does what is written once, and only the classes differ.
  Our own controls are in `../player-frame.tsx`: a YouTube lesson always has them, an uploaded video
  only when the learner's name is drawn over it (`../named-video.tsx`, `../name-over-video.tsx`).
- **The blog** is a server page, so it picks its drawing on the server, from `fetchLearnSite().look`.
- **The certificate** is one document, printed as the trainer set it in the studio (`/lms/certificates/design`):
  the server sends the design, the words and the pictures. Neither look may change it; only the page
  around it differs. Its QR code opens `/verify/{serial}`
  (`verify.tsx`, public and never indexed).

To redraw one: move its state and requests into `../use-*.ts`, point the classic view at that hook
with its markup untouched, then write the new view here.

## The kit

- `ui.tsx`: `LearnContainer`, `LearnSection` (`plain`, `tint`, `sunken`), `LearnHeading`,
  `LearnPageHeader`, `LearnButton` (`solid` once per view, `outline`, `soft`, `quiet`, `onBrand`,
  `onPhoto`), `LearnMoreLink`, `LearnChip`, `LearnNote`, `LearnEmpty`, `LearnFailed` (with retry;
  `message` when the page knows why, `children` for a second way onward), `LearnSkeleton`,
  `LearnSearchField`, `LearnChoice` (a filter's answer), `learnFieldClass`.
- `course-card.tsx`: `LearnCourseGrid`, `LearnCourseList`, `LearnCourseCard`,
  `LearnCourseSpotlight` (the only course), `LearnPrice`, `LearnProgress`, `LearnCourseSkeletons`.
- `book-card.tsx`: `LearnBookCard`, `LearnBookGrid`, `LearnBookSkeletons`. A book is a portrait.
- `pay.tsx`: `LearnAccount` (the number to pay into, with copy), `LearnOrderStatus`,
  `LearnSignInFirst`, `LearnBackLink`, `LearnPageSkeleton`.
- `lesson.tsx`: `LearnStageNote` (nothing plays, and why), `LearnLessonFile`, `LearnLessonText`.
- `art.tsx`: `LearnImage` (falls back when the address is empty or dead), `CourseCover`,
  `LearnAvatar`, `READY_HERO`, `readyCover`. Photographs, never drawings: a hero or a cover the
  trainer has not uploaded is a ready photo from `public/learn`. A person is the exception: their
  letter, never somebody else's face. Never an empty `src`.
- `menu.tsx`: `LearnMenu` and `useDismiss` (Escape, a press outside, moving to another page).
- Windows: `SiteModal`, a bottom sheet on phones. Painted in `app/learn-look.css`.

## Colours, type, corners

The trainer picks one colour. `theme.ts` works out every pair from it and `theme.test.ts` holds
them at 4.5:1 for any colour, so:

- text in the brand colour is `text-learn-accent`, never `text-learn-brand`;
- on `bg-learn-brand` the text is `text-learn-on-brand`, never white.

Neutrals: `learn-ink`, `learn-muted`, `learn-faint` (never text), `learn-rule`, `learn-rule-strong`,
`learn-ground`, `learn-sunken`, and `learn-ok`, `learn-bad` with `-tint`. Corners: `rounded-learn`,
`rounded-learn-control`. One family, IBM Plex Sans Arabic (`public/learn/plex`), for headings and text.
`.learn-night` is the dark ground at the top of the home and of a course's page: put it on the
section and every `learn-*` colour inside follows, the brand's button included.
`learn-focus` and `learn-press` go on everything that can be pressed.

## Rules that are easy to break

- Short pages. The template's ready paragraphs (features, steps, about, the closing ask) are not
  shown here: a block appears once the trainer has written something in it.
- In dev, turbopack drops `sm:`/`lg:` versions of the start/end classes (`lg:end-0`, `lg:ms-auto`);
  the production build has them. Where the layout hangs on one, write it in `learn-look.css`.
- Keep the ids `site-header`, `site-hero`, `site-stats`, `courses`, `site-features`, `site-steps`,
  `site-about`, `site-instructors`, `site-testimonials`, `site-faq`, `site-cta`, `site-footer`,
  `booking`: the site builder scrolls to them.
- The trainer's own words carry `dir="auto"` and `break-words`. Prices never wrap or truncate.
- Targets are 40px or more. Every grid starts at `grid-cols-1`. Breakpoints in rem.
- A bar fixed to the bottom calls `useBottomBarInset`, so the footer and WhatsApp button clear it.
- Nothing here imports `../sections.tsx`: it imports this folder.
- Tests: `describeBothLooks` (`src/test/learn-site.tsx`) runs a rule against both drawings.
