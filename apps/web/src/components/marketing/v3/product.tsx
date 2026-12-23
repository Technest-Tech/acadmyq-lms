import type { SiteCopy } from "@/content/marketing/v3/types";
import { Pb } from "./kit";
import { GO } from "./links";
import {
  CourseAndCertificate,
  Courses,
  Dashboard,
  Devices,
  End,
  Fan,
  FourThings,
  Frame,
  Hero,
  HowItStarts,
  Lesson,
  Money,
  Parent,
  PayStrip,
  Pricing,
  Questions,
  Sell,
  Video,
  WorksWith,
} from "./sections";

/** Addresses shared before the redesign (`#tour`, `#features`, `#questions`) still land somewhere. */
function OldAnchor({ id }: { id: string }) {
  return <span id={id} style={{ display: "block" }} />;
}

type P = { t: SiteCopy; ar: boolean };

/** `/academy-management`: the home page's sections that are about running an academy. */
export function AcademyPage({
  t,
  ar,
  price,
}: P & { price?: { students: number; annual: boolean } }) {
  const p = { t, ar };
  const c = t.academyPage;
  return (
    <div className="dc">
      <Frame>
        <Hero h1={c.h1} sub={c.sub} note={c.note}>
          <Pb href={GO.trialAcademy}>{c.start}</Pb>
          <Pb href="#pricing" dark={false}>
            {c.second}
          </Pb>
        </Hero>
        <PayStrip {...p} top />
        <OldAnchor id="tour" />
        <Dashboard {...p} />
        <OldAnchor id="features" />
        <FourThings {...p} prices="#pricing" />
      </Frame>
      <Lesson {...p} />
      <Frame>
        <Parent {...p} />
        <Money {...p} />
        <Devices {...p} />
        <WorksWith {...p} />
        <HowItStarts {...p} />
        <Pricing {...p} initial={price} only="academy" />
        <OldAnchor id="questions" />
        <Questions {...p} items={c.faq} />
      </Frame>
      <End {...p} only="academy" />
    </div>
  );
}

/** `/course-platform`: the home page's sections that are about selling recorded courses. */
export function CoursesPage({ t, ar }: P) {
  const p = { t, ar };
  const c = t.coursesPage;
  return (
    <div className="dc">
      <Frame>
        <Hero h1={c.h1} sub={c.sub} note={c.note}>
          <Pb href={GO.trialCourses}>{c.start}</Pb>
          <Pb href={GO.templates} dark={false}>
            {c.second}
          </Pb>
        </Hero>
      </Frame>
      <Fan {...p} only="courses" />
      <Frame>
        <PayStrip {...p} />
        <OldAnchor id="tour" />
        <Courses {...p} />
        <OldAnchor id="features" />
        <Video {...p} />
        <Sell {...p} />
        <CourseAndCertificate {...p} />
        <Devices {...p} />
        <Pricing {...p} only="courses" />
        <OldAnchor id="questions" />
        <Questions {...p} items={c.faq} />
      </Frame>
      <End {...p} only="courses" />
    </div>
  );
}
