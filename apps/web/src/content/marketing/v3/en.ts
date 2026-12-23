import type { SiteCopy } from "./types";

/**
 * The words of the public site, third design, in English.
 *
 * The design was written in Arabic only; this follows it line for line in plain English. The same
 * rules hold: no emoji, no invented numbers, no client names, and no price of ours typed by hand.
 */
export const en: SiteCopy = {
  currency: "EGP",
  brandLine:
    "A system for running academies, and a platform for selling courses. Each is its own subscription.",

  nav: {
    pages: "Pages",
    academy: "Academy system",
    courses: "Course platform",
    templates: "Templates",
    pricing: "Pricing",
    faq: "Questions",
    login: "Sign in",
    start: "Start free",
    menu: "Menu",
    book: "Book a call",
    other: "العربية",
  },

  footer: {
    academy: {
      title: "Academy system",
      links: ["Schedule and attendance", "Invoices and payroll", "Parent page"],
    },
    courses: {
      title: "Course platform",
      links: ["Building a course", "Selling and receipts", "Templates"],
    },
    company: {
      title: "Acadmyq",
      links: ["Pricing", "Questions", "Contact us"],
    },
    whatsapp: "WhatsApp",
    privacy: "Privacy policy",
    terms: "Terms",
  },

  marks: {
    visa: "Visa",
    mc: "Mastercard",
    vodafone: "Vodafone Cash",
    orange: "Orange Cash",
    insta: "InstaPay",
    bank: "Bank transfer",
    whatsapp: "WhatsApp",
    googlemeet: "Google Meet",
    zoom: "Zoom",
  },

  phones: {
    academy: "Noon Academy",
    parent: {
      hello: "Hello, Laila's mum",
      kids: ["Laila", "Omar"],
      next: "Next lesson",
      teacher: "Ms Hoda",
      when: "Tue, 6:00 pm",
      enter: "Join the lesson",
      pack: "8-lesson package",
      left: "5 left",
      report: "Last lesson's report",
      came: "Attended",
      note: "Read all of lesson four. Homework: page 12.",
      bill: "December invoice",
      upload: "Upload receipt",
    },
    teacher: {
      title: "Your lessons today",
      since: "Started 5 minutes ago",
      student: "Omar Fathy",
      level: "Conversation, level two",
      marks: ["Attended", "Absent", "Excused"],
      count: "3 lessons",
      rows: [
        ["4:00", "Laila Hassan", "Done", "ok"],
        ["5:00", "Omar Fathy", "Now", "b"],
        ["6:30", "Grammar group", "6 students", "g"],
      ],
      pay: "Your pay so far",
      hours: "38 hours",
    },
  },

  templates: {
    title: "Course site templates | Acadmyq",
    description:
      "Three complete site templates for selling your courses: a language academy, a Quran teacher, and a trainer under their own name. Open a live preview of each.",
    h1: "Choose your *template*,\npublish today",
    sub: "Each template is a complete site for a different kind of teaching. Open the preview and browse it the way your student will.",
    open: "Open the preview",
    colours: "Template colours",
    shot: "The {name} template on a computer",
    list: [
      {
        slug: "dad",
        name: "Daad",
        forWhom: "For a language academy or a centre with groups",
        body: "A photo of your groups, tiles with the letters of your languages in your colours, and groups with their times and seats.",
        points: [
          "Group times and seats left",
          "A page for the teachers",
          "The lesson recording and its short clips",
        ],
      },
      {
        slug: "sanad",
        name: "Sanad",
        forWhom: "For a Quran teacher or a memorisation school",
        body: "A calm green, a photo that fills the top of the page, and a clear naskh face. The visitor picks a path, then a time.",
        points: [
          "Paths with their prices",
          "First lesson booked from the open times",
          "The student's log after every lesson",
        ],
      },
      {
        slug: "adasa",
        name: "Adasa",
        forWhom: "For a trainer selling under their own name",
        body: "Your photo fills the screen, with your courses right below it. The first lesson is open to watch.",
        points: [
          "A page for each course with its curriculum",
          "A free lesson before buying",
          "Card, or a transfer with a receipt",
        ],
      },
    ],
    otherH: "Have another look in mind?",
    demo: "A sample of the {name} template, in Arabic. Names and prices are for show.",
    use: "Use this template",
    back: "All templates",
  },

  site: {
    title: "Acadmyq: run your academy, sell your courses",
    description:
      "Lessons, invoices and teacher pay in one dashboard, or a site under your own name that sells your recorded courses. Try it free.",
  },

  academyPage: {
    title: "Academy management: lessons, invoices and payroll | Acadmyq",
    description:
      "Schedule, attendance, packages, invoices, teacher pay and a page for every parent, in one dashboard. Try it free for 5 days.",
    h1: "Your whole academy\nin one dashboard",
    sub: "Schedule, attendance, invoices, teacher pay and a page for every parent. A lesson is marked once, and the rest is worked out from it.",
    start: "Start a 5-day trial",
    second: "Pricing",
    note: "Free trial, no card needed",
    fan: "",
    priceH: "The price follows your student count",
    priceP:
      "Move the slider to your number today. The price changes only when you grow.",
    faq: [
      [
        "My data is in Excel. What do I do with it?",
        "Send us the file on the first day, and we will tell you what moves as it is and what needs tidying.",
      ],
      [
        "Does a teacher see all of the academy's data?",
        "No. A teacher sees only their own schedule, students and pay, and none of the academy's accounts.",
      ],
      [
        "How does the students' money reach me?",
        "Straight to your account: a card through your own payment account, or a transfer you check from its receipt.",
      ],
      [
        "Does a parent need an app?",
        "No. A private link opens in the browser with no password.",
      ],
      [
        "Is WhatsApp included in the price?",
        "Linking your number and sending reminders from it is a separate add-on, and its price changes with the number of students.",
      ],
      [
        "What happens after the trial?",
        "You choose your plan and carry on with your data as it is, or you stop.",
      ],
    ],
  },

  coursesPage: {
    title:
      "Course platform: a site under your name that sells your courses | Acadmyq",
    description:
      "A site in a template you choose, on your own domain: video lessons, quizzes, certificates and coupons, with no share of your sales. Try it free for 7 days.",
    h1: "A site in *your name*\nthat sells your courses",
    sub: "Choose a template, upload your lessons, set the price. Students pay and watch on your own site, and we take no share of your sales.",
    start: "Start a 7-day trial",
    second: "See the templates",
    note: "Free trial, no card needed",
    fan: "Three phones showing site templates: Daad, Adasa and Sanad",
    priceH: "One subscription, no share of your sales",
    priceP: "The site, the hosting and the dashboard in one subscription.",
    faq: [
      [
        "Do I need technical experience?",
        "No. You upload lessons and write your site's text from a ready dashboard. Hosting and updates are on us.",
      ],
      [
        "Do you take a share of my sales?",
        "No. What the student pays reaches you in full after payment fees.",
      ],
      [
        "Does the platform stop screen recording?",
        "No system can stop it completely. The student's name shows over the video the whole time, so you know where any clip came from.",
      ],
      [
        "Can a visitor see anything before buying?",
        "Yes. You open any lesson you choose as a preview, and the visitor sees the full curriculum.",
      ],
      [
        "Is the academy system in the same subscription?",
        "No. Each is its own subscription with its own dashboard. Pick what fits your work.",
      ],
      [
        "What happens after the trial?",
        "You choose your plan and carry on with your data as it is, or you stop.",
      ],
    ],
  },

  home: {
    hero: {
      h1: "Run your academy.\nSell your courses.",
      sub: "Lessons, invoices and teacher pay in one dashboard. Or a site under your own name that sells your recorded courses.",
      start: "Start your trial",
      watch: "See the system",
      note: "Free trial: 5 days for the academy system, 7 days for the course platform",
      fan: "Five screens: the parent page, a teacher's day, and three site templates",
    },
    pay: {
      label: "Payment methods",
      text: "Payment methods your students\nand their parents already use",
    },
    dash: {
      h: "Today's lessons and the month's profit on one screen",
      p: "Who attended, who has not paid, and what is left for you after payroll.",
      window: "لوحة الأكاديمية",
      alt: "The academy dashboard: net profit, today's lessons and invoices waiting to be paid",
    },
    four: {
      h: "Everything that lived in a notebook and Excel, here",
      p: "Four things that take your time every month. The system works them out from the lesson itself.",
      cells: [
        [
          "Schedule and attendance",
          "A repeating slot is written once, and the teacher marks attendance with one tap.",
          "sched",
        ],
        [
          "Invoices and packages",
          "Monthly, or a package of lessons. The invoice is worked out from the lessons alone.",
          "bills",
        ],
        [
          "Teacher pay",
          "By the hour, per student, or a fixed salary. Every deduction carries its reason.",
          "pay",
        ],
        [
          "Parent page",
          "One link with attendance, the report, homework and the invoice.",
          "parent",
        ],
      ],
      trial: "Start a 5-day trial",
      prices: "Pricing",
    },
    lesson: {
      h: "A lesson is marked once,\nand everything after it changes",
      p: "The teacher presses one button. The package, the invoice, the pay and the parent page change in the same moment.",
      group: "What happened in the lesson?",
      student: "Laila Hassan",
      slot: "4:00 pm lesson with Ms Hoda",
      rows: ["Laila's package", "Lesson value", "Ms Hoda's pay", "Parent page"],
      states: {
        came: {
          title: "Attended",
          body: "The lesson comes off her package, and the teacher's hour is added to her pay.",
          now: "Attended, lesson finished",
          values: ["4 left", "150 EGP", "Up 90 EGP", "Attended"],
          notes: [
            "It was 5 before the lesson",
            "From an 8-lesson package at 1,200",
            "One hour at 90",
            "With the report and homework",
          ],
        },
        missed: {
          title: "Absent, no excuse",
          body: "Counted or not counted: your academy's policy decides.",
          now: "Absent without an excuse",
          values: ["4 left", "150 EGP", "Up 90 EGP", "Absent"],
          notes: [
            "Unexcused absence, counted",
            "From an 8-lesson package at 1,200",
            "The teacher was there on time",
            "The parent sees it at once",
          ],
        },
        excused: {
          title: "Excused beforehand",
          body: "The lesson stays in her balance, and the account does not change.",
          now: "Excused before the lesson",
          values: ["5 left", "Nothing", "Unchanged", "Excused"],
          notes: [
            "The lesson was not deducted",
            "The lesson is kept for her",
            "No hour and no deduction",
            "The parent sees it at once",
          ],
        },
      },
      more: [
        ["users", "Groups", "Attendance for each student inside one lesson."],
        [
          "book",
          "Lesson packages",
          "You know what each student used and what is left.",
        ],
        [
          "clock",
          "Pending lessons",
          "A lesson that ended unmarked shows up for you.",
        ],
        [
          "star",
          "Trial lesson",
          "Book it, then turn the student into a subscriber.",
        ],
        ["img", "Report image", "With your logo, ready to send to the parent."],
        [
          "lock",
          "Team permissions",
          "Each member of staff sees only their part.",
        ],
        ["chart", "Expenses", "Rent, ads and tools, taken off the profit."],
        ["award", "Certificates", "Ready designs in your academy's name."],
        [
          "msg",
          "WhatsApp reminders",
          "From your own number, a separate add-on.",
        ],
        ["file", "Excel file", "Download all your data whenever you want."],
      ],
      trial: "Start a 5-day trial",
    },
    parent: {
      h: "Parents are reassured without calling you",
      p: "They get a link in their child's name. It opens on the phone with no app and no password.",
      points: [
        [
          "ok",
          "Attendance as it happens",
          "Attended or absent, and how many lessons are left in the package.",
        ],
        [
          "file",
          "A report after the lesson",
          "What was read, the homework, and the teacher's note.",
        ],
        [
          "rec",
          "The invoice on the same page",
          "They pay, or upload the transfer picture, and you are notified.",
        ],
      ],
      photo:
        "A boy with headphones takes his lesson on a tablet, his mother behind him",
      card: "Report",
      who: "Omar Fathy, Wed",
      scores: [
        ["Reading", "9/10", 90],
        ["Memorising", "8/10", 80],
        ["Focus", "7/10", 70],
      ],
      homeworkLabel: "Homework:",
      homework: "page 12, from the first line",
    },
    money: {
      h: "Your profit in front of you, before the month ends",
      p: "What you collected, minus payroll, minus expenses. The number is ready every day without Excel.",
      points: [
        [
          "wal",
          "The money reaches you directly",
          "It goes into your own account, and we take no share of it.",
        ],
        [
          "chart",
          "Every pound with its source",
          "Who paid, by which method, and who has not paid yet.",
        ],
      ],
      month: "December",
      net: "Net profit so far",
      amount: "23,100",
      open: "Open details",
      rows: [
        ["vodafone", "Vodafone Cash wallet", "Karim Adel's family", "+2,400"],
        ["insta", "InstaPay", "Salma Ahmed", "+1,200"],
        ["visa", "Bank card", "Mona Tarek's family", "+1,800"],
      ],
    },
    courses: {
      h: "Have recorded lessons? Sell them from your own site",
      p: "The course platform is a separate subscription: upload the lesson, set the price, and publish on your domain.",
      all: "All templates",
      window: "بناء الدورة",
      alt: "The course builder: curriculum, video, lesson settings and price",
      templates: [
        ["Daad", "For a language academy or a centre", "dad"],
        ["Sanad", "For a Quran teacher or school", "sanad"],
        ["Adasa", "For a trainer under their own name", "adasa"],
      ],
      firstPage: "First page of the template",
      live: "Live preview",
      otherH: "Have another look in mind for your site?",
      otherP:
        "Send us a site you like, and we will tell you the closest template to it.",
      write: "Message us",
    },
    video: {
      h: "Every video carries the name of who is watching",
      p: "The student's name moves over the lesson for as long as it plays. If a clip gets out, you know where it came from.",
      points: [
        [
          "ok",
          "In the order you choose",
          "The next lesson opens after the one before it is finished.",
        ],
        ["eye", "A free preview lesson", "A visitor watches it before buying."],
        [
          "users",
          "Each student's progress",
          "Who finished, who stopped, and at which lesson.",
        ],
      ],
      alt: "A teacher explaining a recorded lesson",
      name: "Salma Ahmed",
    },
    sell: {
      h: "The student pays, and the course opens",
      p: "A card, or a transfer with its picture uploaded. You check the receipt from your phone and activate with one tap.",
      points: [
        [
          "star",
          "Coupons with an end date",
          "A percentage or an amount, and for a limited number if you want.",
        ],
        [
          "quiz",
          "Quizzes that mark themselves",
          "A question bank, and a result the moment it is handed in.",
        ],
        [
          "wal",
          "No share of your sales",
          "What the student pays reaches you in full after payment fees.",
        ],
      ],
      course: "Photography basics",
      lessons: "24 lessons in 4 units",
      price: "950",
      coupon: "Coupon",
      total: "Total",
      due: "760",
      payNow: "Pay now",
      buyer: "Salma Ahmed",
      receipt: "Uploaded the transfer receipt two minutes ago",
      activate: "Activate",
    },
    two: {
      cells: [
        [
          "A course with everything in it",
          "Video, file, audio and quiz, in a curriculum you arrange by dragging.",
          "course",
        ],
        [
          "A certificate anyone can check",
          "A code on each certificate opens a page that proves its owner and course.",
          "cert",
        ],
      ],
      trial: "Start a 7-day trial",
      see: "See the Adasa template",
    },
    devices: {
      h: "Opens on every device, in the browser",
      p: "Nothing to install. You on the computer, the teacher on a phone, the student on a tablet.",
      alt: "A desktop, a laptop, a tablet and a phone",
    },
    works: {
      h: "Works with what you use now",
      p: "Your lesson links and your payment methods stay as they are.",
      items: [
        ["whatsapp", "WhatsApp", "Reminders, extra"],
        ["zoom", "Zoom", "A link per teacher"],
        ["googlemeet", "Google Meet", "A link per teacher"],
        ["visa", "Visa", "Card"],
        ["mc", "Mastercard", "Card"],
        ["vodafone", "Vodafone Cash", "Wallet"],
        ["orange", "Orange Cash", "Wallet"],
        ["insta", "InstaPay", "Transfer"],
      ],
    },
    who: {
      h: "Pick what looks like your work",
      p: "Every path ends with a trial on your own data.",
      rows: [
        [
          "globe",
          "Online academies",
          "Quran, languages or school subjects, with teachers and students in more than one country.",
          "academy",
        ],
        [
          "home",
          "Centres",
          "Groups at fixed times, with attendance and expenses every month.",
          "academy",
        ],
        [
          "book",
          "Teachers",
          "A recorded explanation and a quiz after each unit, instead of repeating the lesson every time.",
          "courses",
        ],
        [
          "users",
          "Trainers",
          "A course under your name and your site, from the first free lesson to the certificate.",
          "courses",
        ],
      ],
    },
    how: {
      h: "From signing up to the first lesson",
      p: "Four steps, and we are with you in each one.",
      steps: [
        [
          "users",
          "Add your students and teachers",
          "Type them in, or send us an Excel file.",
        ],
        ["cal", "Set the times", "Every repeating lesson is written once."],
        [
          "msg",
          "Send the links",
          "The teacher opens their day, and the parent opens their page.",
        ],
        [
          "chart",
          "Follow the first week",
          "Attendance, invoices and pay build up on their own.",
        ],
      ],
      card: "Students",
      students: [
        ["Laila Hassan", "with Hoda Samy", "Sat and Tue", "6:00 pm", 2],
        ["Omar Fathy", "with Hoda Samy", "Sun and Wed", "5:00 pm", 3],
        ["Karim Adel", "with Tarek Fahmy", "Mon and Thu", "6:30 pm", 3],
      ],
      add: "Add a student",
      save: "Save and send the links",
    },
    pricing: {
      h: "The price follows your student count",
      p: "Move the slider to your number today. The price changes only when you grow.",
      academy: "Academy system",
      period: "Billing period",
      monthly: "Monthly",
      yearly: "Yearly, pay for {months} months",
      perMonth: "per month",
      perYear: "per year",
      students: "students",
      upTo: "Up to {limit} students.",
      beyond: "{price} for every {block} students past {limit}.",
      includes:
        "Includes the schedule, invoices, payroll, the parent page and a sign-in door in your name. WhatsApp is a separate add-on.",
      trial: "Start a 5-day trial",
      courses: "Course platform",
      coursesPrice: "[Price to be set before launch]",
      coursesBody:
        "Your site in a template you choose, with lessons, quizzes, certificates and coupons. No share of your sales.",
      coursesTrial: "Start a 7-day trial",
    },
    faq: {
      h: "Questions before the trial",
      p: "Your question is not here? Write to us and we will answer.",
      items: [
        [
          "Are the two systems one subscription?",
          "No. Academy management is one subscription and the course platform is another, each with its own dashboard. Pick what fits your work.",
        ],
        [
          "My data is in Excel. What do I do with it?",
          "Send us the file on the first day, and we will tell you what moves as it is and what needs tidying.",
        ],
        [
          "How does the students' money reach me?",
          "Straight to your account: a card through your own payment account, or a transfer you check from its receipt.",
        ],
        [
          "Does a parent need an app?",
          "No. A private link opens in the browser with no password.",
        ],
        [
          "Is WhatsApp included in the price?",
          "Linking your number and sending reminders from it is a separate add-on, and its price changes with the number of students.",
        ],
        [
          "What happens after the trial?",
          "You choose your plan and carry on with your data as it is, or you stop.",
        ],
      ],
    },
    end: {
      h: "Start with your first student",
      p: "We set up a trial account for you, and plan the first day with you.",
      academy: "Try the academy system",
      courses: "Try the course platform",
      book: "Or book a call and we will walk you through it",
    },
  },
};
