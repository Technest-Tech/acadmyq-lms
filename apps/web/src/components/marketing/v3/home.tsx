import type { SiteCopy } from "@/content/marketing/v3/types";
import { Pb } from "./kit";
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
  WhoFor,
  WorksWith,
} from "./sections";

/** The home page of acadmyq.com, third design: every section, in the order the design gives. */
export function Home({
  t,
  ar,
  price,
}: {
  t: SiteCopy;
  ar: boolean;
  /** A plan carried in the address (`/?students=120&annual=1#pricing`), back from the trial form. */
  price?: { students: number; annual: boolean };
}) {
  const p = { t, ar };
  const hero = t.home.hero;
  return (
    <div className="dc">
      <Frame>
        <Hero h1={hero.h1} sub={hero.sub} note={hero.note}>
          <Pb href="#start">{hero.start}</Pb>
          <Pb href="#academy" dark={false}>
            {hero.watch}
          </Pb>
        </Hero>
      </Frame>
      <Fan {...p} />
      <Frame>
        <PayStrip {...p} />
        <Dashboard {...p} />
        <FourThings {...p} />
      </Frame>
      <Lesson {...p} />
      <Frame>
        <Parent {...p} />
        <Money {...p} />
        <Courses {...p} />
        <Video {...p} />
        <Sell {...p} />
        <CourseAndCertificate {...p} />
        <Devices {...p} />
        <WorksWith {...p} />
        <WhoFor {...p} />
        <HowItStarts {...p} />
        <Pricing {...p} initial={price} />
        <Questions {...p} />
      </Frame>
      <End {...p} />
    </div>
  );
}
