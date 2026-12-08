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
import { FREE_COURSE_HASH, VERIFY_HASH, hashRoute } from "./lib/freeCourse";
import { useEffect, useState } from "react";
import { MotionConfig } from "motion/react";

export default function App() {
  // Standalone pages live on their own hash; anything else is a section of the main site
  const [route, setRoute] = useState(() => (typeof window !== 'undefined' ? hashRoute(window.location.hash) : ''));

  useEffect(() => {
    const onHash = () => setRoute(hashRoute(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const showAdmin = route === '#admin';

  if (route === FREE_COURSE_HASH || route === VERIFY_HASH) {
    return (
      <MotionConfig reducedMotion="user">
        {route === FREE_COURSE_HASH ? <FreeComputerCourse /> : <CertificateVerify />}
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
