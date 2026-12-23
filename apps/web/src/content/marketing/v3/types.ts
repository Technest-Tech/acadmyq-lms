import type { IconName, MarkName } from "@/components/marketing/v3/kit";

/** An icon, a title and one line. */
export type Point = readonly [icon: IconName, title: string, body: string];
/** A title, one line, and the picture's file name without its extension. */
/** The drawings of the feature cells, by file name in public/marketing/v3. */
export type CellDrawing =
  | "sched"
  | "bills"
  | "pay"
  | "parent"
  | "course"
  | "cert";
export type Cell = readonly [title: string, body: string, image: CellDrawing];
export type LessonState = {
  title: string;
  body: string;
  now: string;
  values: readonly [string, string, string, string];
  notes: readonly [string, string, string, string];
};
export type Face = 0 | 1 | 2 | 3 | 4 | 5;

/** The three course-site templates, by the name in their address. */
export type TemplateSlug = "dad" | "sanad" | "adasa";

export type ProductCopy = {
  title: string;
  description: string;
  h1: string;
  sub: string;
  start: string;
  second: string;
  note: string;
  /** What the fan of phones shows, for someone who cannot see it. Empty where there is no fan. */
  fan: string;
  priceH: string;
  priceP: string;
  faq: readonly (readonly [string, string])[];
};

export type SiteCopy = {
  currency: string;
  brandLine: string;
  nav: {
    pages: string;
    academy: string;
    courses: string;
    templates: string;
    pricing: string;
    faq: string;
    login: string;
    start: string;
    menu: string;
    book: string;
    /** The OTHER language's name, written in that language. */
    other: string;
  };
  footer: {
    academy: { title: string; links: readonly [string, string, string] };
    courses: { title: string; links: readonly [string, string, string] };
    company: { title: string; links: readonly [string, string, string] };
    whatsapp: string;
    privacy: string;
    terms: string;
  };
  marks: Record<MarkName, string>;
  phones: {
    academy: string;
    parent: {
      hello: string;
      kids: readonly [string, string];
      next: string;
      teacher: string;
      when: string;
      enter: string;
      pack: string;
      left: string;
      report: string;
      came: string;
      note: string;
      bill: string;
      upload: string;
    };
    teacher: {
      title: string;
      since: string;
      student: string;
      level: string;
      marks: readonly [string, string, string];
      count: string;
      rows: readonly (readonly [
        time: string,
        who: string,
        state: string,
        tone: "ok" | "b" | "g",
      ])[];
      pay: string;
      hours: string;
    };
  };
  /** The home page's title and description, for search results and link cards. */
  site: { title: string; description: string };
  academyPage: ProductCopy;
  coursesPage: ProductCopy;
  templates: {
    title: string;
    description: string;
    h1: string;
    sub: string;
    open: string;
    colours: string;
    /** `{name}` is the template's name, here and in `demo`. */
    shot: string;
    list: readonly {
      slug: TemplateSlug;
      name: string;
      forWhom: string;
      body: string;
      points: readonly string[];
    }[];
    otherH: string;
    demo: string;
    use: string;
    back: string;
  };
  home: {
    hero: {
      h1: string;
      sub: string;
      start: string;
      watch: string;
      note: string;
      fan: string;
    };
    pay: { label: string; text: string };
    dash: { h: string; p: string; window: string; alt: string };
    four: {
      h: string;
      p: string;
      cells: readonly Cell[];
      trial: string;
      prices: string;
    };
    lesson: {
      h: string;
      p: string;
      group: string;
      student: string;
      slot: string;
      rows: readonly [string, string, string, string];
      states: Record<"came" | "missed" | "excused", LessonState>;
      more: readonly Point[];
      trial: string;
    };
    parent: {
      h: string;
      p: string;
      points: readonly Point[];
      photo: string;
      card: string;
      who: string;
      scores: readonly (readonly [string, string, number])[];
      homeworkLabel: string;
      homework: string;
    };
    money: {
      h: string;
      p: string;
      points: readonly Point[];
      month: string;
      net: string;
      amount: string;
      open: string;
      rows: readonly (readonly [
        mark: MarkName,
        how: string,
        who: string,
        amount: string,
      ])[];
    };
    courses: {
      h: string;
      p: string;
      all: string;
      window: string;
      alt: string;
      templates: readonly (readonly [
        name: string,
        forWhom: string,
        slug: TemplateSlug,
      ])[];
      firstPage: string;
      live: string;
      otherH: string;
      otherP: string;
      write: string;
    };
    video: {
      h: string;
      p: string;
      points: readonly Point[];
      alt: string;
      name: string;
    };
    sell: {
      h: string;
      p: string;
      points: readonly Point[];
      course: string;
      lessons: string;
      price: string;
      coupon: string;
      total: string;
      due: string;
      payNow: string;
      buyer: string;
      receipt: string;
      activate: string;
    };
    two: { cells: readonly Cell[]; trial: string; see: string };
    devices: { h: string; p: string; alt: string };
    works: {
      h: string;
      p: string;
      items: readonly (readonly [MarkName, string, string])[];
    };
    who: {
      h: string;
      p: string;
      rows: readonly (readonly [
        icon: IconName,
        title: string,
        body: string,
        product: "academy" | "courses",
      ])[];
    };
    how: {
      h: string;
      p: string;
      steps: readonly Point[];
      card: string;
      students: readonly (readonly [
        name: string,
        teacher: string,
        days: string,
        time: string,
        face: Face,
      ])[];
      add: string;
      save: string;
    };
    pricing: {
      h: string;
      p: string;
      academy: string;
      period: string;
      monthly: string;
      /** `{months}` is the number of months a year is charged for. */
      yearly: string;
      perMonth: string;
      perYear: string;
      students: string;
      /** `{limit}` students, `{word}` the noun in the form that number takes. */
      upTo: string;
      /** `{price}` for each `{block}` students past `{limit}`. */
      beyond: string;
      includes: string;
      trial: string;
      courses: string;
      coursesPrice: string;
      coursesBody: string;
      coursesTrial: string;
    };
    faq: {
      h: string;
      p: string;
      items: readonly (readonly [string, string])[];
    };
    end: {
      h: string;
      p: string;
      academy: string;
      courses: string;
      book: string;
    };
  };
};
