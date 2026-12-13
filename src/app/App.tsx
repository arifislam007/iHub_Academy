import { Navigation } from "./components/Navigation";
import Admin from "./components/Admin";
import { Footer } from "./components/Footer";
import { ScrollToTop } from "./components/ScrollToTop";
import { FreeComputerCourse } from "./components/FreeComputerCourse";
import { CertificateVerify } from "./components/CertificateVerify";
import { OnlineCourses, ENROLL_HASH } from "./components/OnlineCourses";
import { CampaignRoute } from "./components/CampaignPage";
import { OffersPage, OFFERS_HASH } from "./components/OffersPage";
import { CourseDetailPage, COURSE_ROUTE } from "./components/CourseDetailPage";
import { FloatingContact } from "./components/HomeExtras";
import { SitePage } from "./components/SitePages";
import { FREE_COURSE_HASH, VERIFY_HASH } from "./lib/freeCourse";
import { currentRoute, installLinkHandler, useLocationKey, type MainPage } from "./lib/router";
import { useEffect, useRef } from "react";
import { MotionConfig } from "motion/react";
import { trackPixel } from "./lib/metaPixel";

export default function App() {
  // Re-render on every address change; the route is read from the address each time
  const locationKey = useLocationKey();
  const route = currentRoute();
  const routeRef = useRef(route);

  // Same-site links move between pages without reloading
  useEffect(() => installLinkHandler(), []);

  useEffect(() => {
    // The pixel's own PageView covers the first load; count each move to another page after that
    if (route !== routeRef.current) {
      trackPixel('PageView');
      window.scrollTo({ top: 0 });
    }
    routeRef.current = route;
  }, [route]);

  // All running campaigns, buy directly
  if (route === OFFERS_HASH) {
    return (
      <MotionConfig reducedMotion="user">
        <OffersPage />
      </MotionConfig>
    );
  }

  // Public page of a course on sale: /course/<slug>
  if (route.startsWith(COURSE_ROUTE) && route.length > COURSE_ROUTE.length) {
    return (
      <MotionConfig reducedMotion="user">
        <CourseDetailPage key={route} slug={decodeURIComponent(route.slice(COURSE_ROUTE.length))} />
      </MotionConfig>
    );
  }

  // Campaign landing pages: /c/<link name>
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

  const page = (route.startsWith('page:') ? route.slice(5) : 'not-found') as MainPage | 'not-found';

  return (
    // Respect the OS "reduce motion" setting for all motion animations
    <MotionConfig reducedMotion="user">
      <div className="page-shell">
        {route === '#admin' ? (
          <Admin />
        ) : (
          <>
            <Navigation />
            {/* pt-20 reserves space for the fixed h-20 navigation bar */}
            <main className="pt-20">
              {/* A new key per address replays the page's entrance and resets its sections */}
              <SitePage key={locationKey.split('#')[0]} page={page} />
            </main>
            <Footer />
            <FloatingContact />
            <ScrollToTop />
          </>
        )}
      </div>
    </MotionConfig>
  );
}
