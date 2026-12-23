# The studio

The course platform's own workspace: what an `lms.only` account works in instead of the school
app's shell. Everything here is scoped to that workspace; no other account loads a pixel of it.

## Who gets it

One question, one answer: `isStudioAccount(session)` (`account.ts`), true when the session's
capabilities include `lms.only`. It is asked in these places and nowhere else:

- `studio-gate.tsx`, mounted by `app/(app)/layout.tsx`: studio shell or the school's `AppShell`.
- `app/(app)/lms/home.tsx`: the studio overview or the old LMS dashboard at `/lms`.
- `app/(app)/lms/courses/screen.tsx` and `[id]/screen.tsx`: the studio's course pages or the school's.
- `app/(app)/lms/site/screen.tsx` and `payments/screen.tsx`: the studio's pages or the school's.
- `screen.tsx` and `[id]/screen.tsx` under `lms/books`, `lms/quizzes`, `lms/blog` and `lms/bookings`:
  the same choice. A book has a page of its own only in the studio.
- `components/auth-provider.tsx`: the studio writes digits as 0-9 in Arabic too. Format numbers and
  dates through `lib/money.ts` or `numeralLocale()` and they follow.

A Super Admin who entered a course platform gets the studio (the session carries that academy's
capabilities) with an "exit" control. A school that also sells courses (`lms` without `lms.only`)
does not.

## What exists

| File | What it is |
| --- | --- |
| `studio-shell.tsx` | The frame: sidebar, top bar, the scrolling `<main>`. |
| `nav.ts` | The sidebar's entries and their permission and capability checks. |
| `studio-data.tsx` | `useStudioData()`: dashboard (plan, storage, site), orders and bookings waiting, `refresh()`. |
| `panel.tsx` | `StudioPageHeader`, `StudioPanel` (the card), `StudioHeading`. |
| `button.tsx` | `StudioButton` (`primary`, `outline`, `soft`, `quiet`, `danger`), `StudioIconButton`. |
| `feedback.tsx` | `StudioChip`, `StudioCount`, `StudioEmpty`, `StudioNote`, `StudioMeter`, `StudioSkeleton`. |
| `segmented.tsx` | `StudioSegmented`: two to four choices of one thing. |
| `toolbar.tsx` | What sits above a list, and fields: `StudioTabs`, `StudioSearch`, `StudioField`, `StudioCheck`, `studioFieldClass`. |
| `next-step.tsx` | `useNextStep()`: what a new trainer does next (publish, payment method, share), for an empty list. |
| `list.tsx` | `StudioList`, `StudioListRow`, `StudioInitial`. |
| `table.tsx` | `StudioTable`, `StudioTh`, `StudioTr` (`onClick` for a whole-row target), `StudioTd`. |
| `dialog.tsx` | `StudioDialog`: the project's `Modal` (a bottom sheet on a phone) in the studio's look. |
| `save-bar.tsx` | `StudioSaveBar`: the bar that stays at the foot of a page with something to save. |
| `unsaved.tsx` | `useUnsavedPage` (an editor page) and `useUnsavedDialog` (a form in a window): ask before unsaved work is lost. |
| `list-states.tsx` | What a list shows without rows: `StudioListFailed`, `StudioListLoading`, `StudioNoMatch`. Also `StudioFact` and `STUDIO_CELL`. |
| `menu.tsx`, `copy-link.tsx` | `StudioMenu`: the three dots of a row. `StudioCopyLink`: a public address, copied. |
| `plan-notices.tsx`, `plan-screen.tsx` | The plan and storage warnings; the `/lms/plan` page. |
| `overview/` | The home: `overview-screen.tsx`, `sales-chart.tsx`. |
| `courses/` | The library (`courses-screen.tsx`), the editor (`course-editor-screen.tsx`) and the lesson dialog. `fields.tsx` there holds the form controls: `StudioField`, `StudioSwitch`, `StudioLines`, `StudioDisclosure`. |
| `orders/` | `/lms/sales`: `orders-screen.tsx`, and `order-dialog.tsx`, the studio's one order window (the overview opens it too). |
| `learners/` | `/lms/learners`: `learners-screen.tsx`, `learner-dialog.tsx`. |
| `codes/` | `/lms/codes`: `codes-screen.tsx`, `create-codes-dialog.tsx`. |
| `coupons/` | `/lms/coupons`: `coupons-screen.tsx`, `coupon-dialog.tsx` (a new coupon and a change to one). |
| `site/` | "Customise my site" (`site-screen.tsx`), its controls (`site-fields.tsx`) and the preview (`site-preview.tsx`). |
| `payments/` | The receiving accounts: `payments-screen.tsx` and its dialog. |
| `whatsapp/` | `/lms/whatsapp`: `whatsapp-screen.tsx`, the trainer's number and the order messages; only on a plan with WhatsApp. |
| `watch/` | `/lms/watch`: `watch-screen.tsx`, devices per learner and the learner's name over the video. The devices of one learner are in `learners/learner-dialog.tsx`. |
| `books/` | `/lms/books`: `books-screen.tsx`; `/lms/books/[id]`: `book-editor-screen.tsx`, `book-files.tsx`. |
| `quizzes/` | `/lms/quizzes`: `quizzes-screen.tsx`; `[id]`: `quiz-results-screen.tsx`; and `quiz-builder-dialog.tsx`, the one quiz window (the course editor opens it too). `/lms/quizzes/bank`: `bank-screen.tsx`, the question bank. One question is always edited by `question-card.tsx`, in a quiz and in the bank; `import-questions-dialog.tsx` reads a file of questions for either. |
| `certificates/` | `/lms/certificates`: `certificates-screen.tsx` (every certificate issued: search, course and state, Excel, one PDF of several), `certificate-dialog.tsx` (one drawn, its PDF, its name put right, taken back and given back), `issue-dialog.tsx` (one by hand), `use-certificate-pdf.tsx`. `/lms/certificates/design`: `design-screen.tsx` (whose certificate, its design, words, signatures, logo and terms, beside a live preview), `design-picker.tsx`, `picture-field.tsx`. A course's certificate is always drawn by `components/certificates/printed.tsx`. |
| `blog/` | `/lms/blog`: `blog-screen.tsx`; `[id]`: `post-editor-screen.tsx`, with the writing surface in `rich-text.tsx`. |
| `bookings/` | `/lms/bookings`: `bookings-screen.tsx` (the requests), `forms-view.tsx`, `request-dialog.tsx`, `form-dialog.tsx`. |
| `format.ts` | `formatBytes`, `firstName`. |
| `testing.ts`, `testing-ui.tsx` | Fixtures and `renderInStudio()`, for tests only. |

Import from `@/components/studio` (the barrel), except the shell and the gate.

## Tokens

Defined in `app/studio-look.css` under `html[data-look="modern"][data-palette="studio"]`, mapped
into Tailwind in `app/globals.css`. Use the utilities, never a hex value:

- Colour: `studio-blue` (acts), `studio-blue-strong` (its hover), `studio-blue-ink` (blue text on a
  tint), `studio-ink` (text), `studio-muted` (secondary text), `studio-subtle` (resting controls),
  `studio-faint` (decoration only, never text), `studio-rule`, `studio-rule-strong`, `studio-back`
  (page), `studio-surface` (cards), `studio-sunken`, `studio-field`, `studio-tint`,
  `studio-tint-strong`, and the status pairs `studio-ok`, `studio-wait`, `studio-bad` with
  `-tint`. Example: `bg-studio-tint text-studio-blue-ink border-studio-rule`.
- Corners: `rounded-studio` (cards, 15px), `rounded-studio-control` (buttons and fields, 10px),
  `rounded-studio-dialog` (18px).
- Type: `font-studio` (Alexandria) for `h1` and `h2`; everything else is the body face (Almarai for
  Arabic, the system sans for digits and Latin, as in the design). Sizes: `h1` 27px (22px on a
  phone), `h2` 18px, body 14 to 15px, small 13px, never under 12px.
- Motion: `ease-studio`, and the helper classes `studio-press` (hover and press feedback) and
  `studio-focus` (the 3px keyboard ring). Reduced motion is honoured for everything under `.studio`.
- Spacing: 20px between cards (14px on a phone), 24px inside a card (16px on a phone).

Both faces are files in `src/fonts/` (OFL licence beside each), loaded by `next/font/local` in
`fonts.ts`. The studio adds nothing a build has to fetch.

## Building a page

```tsx
"use client";
import { StudioButton, StudioEmpty, StudioPageHeader, StudioPanel } from "@/components/studio";

export function LearnersScreen() {
  return (
    <>
      <StudioPageHeader title={t("title")} action={<StudioButton kind="primary" size="lg">{t("add")}</StudioButton>} />
      <StudioPanel title={t("all")}>
        <StudioEmpty title={t("emptyTitle")} hint={t("emptyHint")} />
      </StudioPanel>
    </>
  );
}
```

- The shell already gives the page its width, padding and scroll. A page starts at its
  `StudioPageHeader`; it adds no wrapper, no max-width and no outer padding.
- `<main>` is the only scroller, so a page's own `sticky top-0` bar sticks under the top bar.
- Strings go in the `studio` namespace of `messages/ar.json` and `en.json`, same keys in both,
  added with small edits. Plain standard Arabic, no emoji, no exclamation marks.
- A new sidebar entry is ONE object in `STUDIO_NAV` (`nav.ts`) and its `studio.nav.<key>` label.
  Give it the same `permission` and `capability` the server enforces for the page.
- The rules and the calls of a page a school also has live in a hook in `components/courses/`
  (`use-course-orders.ts`, `use-order-review.ts`, `use-course-learners.ts`, `use-access-codes.ts`,
  `use-books.ts`, `use-quizzes.ts`, `use-quiz-builder.ts`, `use-question-drafts.ts`, `use-question-bank.ts`,
  `use-certificate-settings.ts`, `use-certificates.ts`, `use-blog.ts`, `use-bookings.ts`)
  that both pages use. A studio screen draws; it does not call the API itself.
- Need the plan, storage, site address or a waiting count? `useStudioData()`. After changing one of
  them (a receipt decided, an upload finished) call its `refresh()`, or from outside React
  `window.dispatchEvent(new Event(STUDIO_REFRESH_EVENT))`.

## Do not

- Do not ask "is this a studio account" any other way than `isStudioAccount`.
- Do not use the school kit's `PageHero`, gradients, glows, shadows on cards, or its violet and
  gold. Cards are flat with a hairline border.
- Do not write a colour, radius or easing by hand; add a token if one is missing.
- Do not put more than one `primary` button in a section.
- Do not truncate money, and do not add two currencies together.
- Write an odd breakpoint in rem (`min-[69.5rem]:`), never px, when it sits beside `sm:` or `lg:`:
  Tailwind orders the two units apart, and the smaller breakpoint wins.
- Do not write a `grid` without a base `grid-cols-1`; do not make a hit target under 40px; do not
  remove the focus ring.
- Do not show a number the server did not send. An empty list says so with `StudioEmpty`.
- Do not show a price for the platform itself. The plan page shows only the price the server sends
  for this client.
- Do not mount `StudioShell` anywhere but `studio-gate.tsx`: a shell mounted by a page is torn down
  on every navigation.
- Do not add a chart library for one chart: `overview/sales-chart.tsx` is hand-written SVG.

## Pages not redrawn yet

None: every page in the studio's sidebar is drawn with this kit. The "shared kit" half of
`studio-look.css` still remaps the shared tokens (`--primary`, `--border`, the violet scale) for the
pieces the studio borrows (the help drawer, toasts); it can be deleted when those have their own look.

A page with two drawings has one brain: what it loads, stores and refuses is a hook both views use
(`components/courses/use-courses-list.ts`, `use-course-editor.ts`, `use-lesson-form.ts`,
`use-media-upload.ts`, `use-site-editor.ts`, `use-payment-methods.ts`). The fields of the public site are
shared too: `site-block-fields.tsx` holds every one, and each view passes the controls it draws them
with (`SiteFieldKit`). A rule changed there changes for the school and the studio together.

## The bell

It lists the orders and booking requests that wait, from the same counts as the sidebar. The
school's `/notifications` page has nothing for a course platform, so nothing in the studio links to
it. A new kind of waiting work is a count in `studio-data.tsx` and a line in `NotificationsBell`.
