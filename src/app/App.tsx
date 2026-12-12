import { Navigation } from "./components/Navigation";
import { Hero } from "./components/Hero";
import { SpokenEnglishCourse } from "./components/SpokenEnglishCourse";
import { ITCourses } from "./components/ITCourses";
import { AssetProgram } from "./components/AssetProgram";
import { WhyChoose } from "./components/WhyChoose";
import { Contact } from "./components/Contact";
import Admin from "./components/Admin";
import { Footer } from "./components/Footer";
import { ScrollToTop } from "./components/ScrollToTop";
import { FreeComputerCourse } from "./components/FreeComputerCourse";
import { CertificateVerify } from "./components/CertificateVerify";
import { OnlineCourses, ENROLL_HASH } from "./components/OnlineCourses";
import { CampaignRoute } from "./components/CampaignPage";
import { OffersPage, OFFERS_HASH } from "./components/OffersPage";
import { FREE_COURSE_HASH, VERIFY_HASH, hashRoute } from "./lib/freeCourse";
import { useEffect, useRef, useState } from "react";
import { MotionConfig } from "motion/react";
import { trackPixel } from "./lib/metaPixel";

export default function App() {
  // Standalone pages live on their own hash; anything else is a section of the main site
  const [route, setRoute] = useState(() => (typeof window !== 'undefined' ? hashRoute(window.location.hash) : ''));
  const routeRef = useRef(route);

  useEffect(() => {
    const onHash = () => {
      const next = hashRoute(window.location.hash);
      // The pixel's own PageView covers the first load. Count switches to or from a
      // standalone page here, but not scrolling between sections (#contact, #courses…)
      const standalone = (r: string) => r === FREE_COURSE_HASH || r === VERIFY_HASH || r === ENROLL_HASH || r === OFFERS_HASH || r.startsWith('#c/');
      if (next !== routeRef.current && (standalone(next) || standalone(routeRef.current))) {
        trackPixel('PageView');
      }
      routeRef.current = next;
      setRoute(next);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const showAdmin = route === '#admin';

  // All running campaigns, buy directly
  if (route === OFFERS_HASH) {
    return (
      <MotionConfig reducedMotion="user">
        <OffersPage />
      </MotionConfig>
    );
  }

  // Campaign landing pages: #c/<link name>
  if (route.startsWith('#c/') && route.length > 3) {
    return (
      <MotionConfig reducedMotion="user">
        <CampaignRoute key={route} slug={decodeURIComponent(route.slice(3))} />
      </MotionConfig>
    );
  }

  if (route === FREE_COURSE_HASH || route === VERIFY_HASH || route === ENROLL_HASH) {
    return (
      <MotionConfig reducedMotion="user">
        {/* The free course shows its campaign page once that is live, otherwise the original page */}
        {route === FREE_COURSE_HASH ? <CampaignRoute slug="free-computer" fallback={<FreeComputerCourse />} /> : route === ENROLL_HASH ? <OnlineCourses /> : <CertificateVerify />}
      </MotionConfig>
    );
  }

  return (
    // Respect the OS "reduce motion" setting for all motion animations
    <MotionConfig reducedMotion="user">
      <div className="page-shell">
        {showAdmin ? (
          <Admin />
        ) : (
          <>
            <Navigation />
            {/* pt-20 reserves space for the fixed h-20 navigation bar */}
            <main className="pt-20">
              <Hero />
              <ITCourses />
              <SpokenEnglishCourse />
              <AssetProgram />
              <WhyChoose />
              <Contact />
            </main>
            <Footer />
            <ScrollToTop />
          </>
        )}
      </div>
    </MotionConfig>
  );
}
