import { useEffect, type FC } from 'react';
import { initLenisScroll } from '../scripts/lenisScroll';
import ThemeScene from '../components/ThemeScene';
import Header from '../components/Header';
import Hero from '../components/Hero';
import CompanionSection from '../components/CompanionSection';
import VectorSection from '../components/VectorSection';
import GraphSection from '../components/GraphSection';
import SyncSection from '../components/SyncSection';
import Principles from '../components/Principles';
import Origin from '../components/Origin';
import Mascot from '../components/Mascot';
import MascotGallery from '../components/MascotGallery';
import Finale from '../components/Finale';
import SiteFooter from '../components/SiteFooter';
import CommunityModal from '../components/CommunityModal';
import DownloadPopup from '../components/DownloadPopup';

export const HomePage: FC = () => {
  useEffect(() => {
    const els = document.querySelectorAll<HTMLElement>('.reveal');
    let observer: IntersectionObserver | null = null;

    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add('is-visible');
              observer?.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.12, rootMargin: '0px' },
      );
      els.forEach((el) => observer?.observe(el));
    } else {
      els.forEach((el) => el.classList.add('is-visible'));
    }

    const cleanupScroll = initLenisScroll();

    return () => {
      observer?.disconnect();
      cleanupScroll();
    };
  }, []);

  return (
    <>
      <ThemeScene />
      <div className="bg-overlay" aria-hidden="true" />
      <Header />
      <main className="page-main">
        <Hero />
        <CompanionSection />
        <VectorSection />
        <GraphSection />
        <SyncSection />
        <Principles />
        <Origin />
        <Mascot />
        <MascotGallery />
        <Finale />
      </main>
      <SiteFooter variant="static" />
      <CommunityModal />
      <DownloadPopup />
    </>
  );
};

export default HomePage;
