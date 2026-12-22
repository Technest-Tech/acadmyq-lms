import type { BookingForm, BookingRequestDetail, BookingRequestRow } from "@/lib/api";

/** Fixtures for the booking screens' own tests. Test-only; nothing in the app imports this. */

export function bookingFixture(overrides: Partial<BookingRequestRow> = {}): BookingRequestRow {
  return {
    id: "r1",
    status: "NEW",
    form_id: "f1",
    form_title: "Book a consultation",
    form_slug: "consultation",
    full_name: "Test Visitor",
    phone: "01000000000",
    email: null,
    course_id: null,
    course_title: null,
    choice: null,
    preferred_date: null,
    preferred_time: null,
    message: null,
    staff_note: null,
    learner_id: null,
    status_changed_at: null,
    created_at: "2026-12-10T22:30:00Z",
    updated_at: null,
    ...overrides,
  };
}

export const bookingDetailFixture = (
  overrides: Partial<BookingRequestDetail> = {},
): BookingRequestDetail => ({
  ...bookingFixture(),
  handled_by_name: null,
  learner: null,
  ...overrides,
});

export function bookingFormFixture(overrides: Partial<BookingForm> = {}): BookingForm {
  return {
    id: "f1",
    slug: "consultation",
    title: "Book a consultation",
    description: "Tell us what you need",
    submit_label: null,
    success_message: null,
    ask_email: true,
    ask_course: false,
    ask_date: true,
    ask_message: true,
    choice_label: null,
    choices: [],
    show_in_nav: true,
    show_on_home: true,
    status: "ACTIVE",
    created_at: null,
    updated_at: null,
    requests_total: 1,
    requests_new: 1,
    url: "https://bright.example/book/consultation",
    ...overrides,
  };
}
