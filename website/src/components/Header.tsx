import type { FC } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { docsHref } from '../data/docs-nav';
import { useApp } from '../context/AppContext';
import LanguageSwitcher from './LanguageSwitcher';
import ThemeToggle from './ThemeToggle';

export const Header: FC = () => {
  const location = useLocation();
  const { locale, dict, openDownloadModal } = useApp();

  const path = location.pathname.replace(/\/+$/, '') || '/';
  const isDocs = /(^|\/)docs(\/|$)/.test(path);
  const isHome = path === '/';
  const targetDocsHref = docsHref(locale);

  return (
    <header className="site-header">
      <div className="container site-header-shell">
        <div className="header-inner">
          <Link to="/" className="brand">
            <img
              src="/assets/images/app-icon.png"
              alt=""
              width="36"
              height="36"
              className="brand-icon"
            />
            <span className="brand-text">
              <span data-i18n="brand.name">{dict.brand.name}</span>
              <span className="brand-suffix" data-i18n="brand.suffix">
                {dict.brand.suffix}
              </span>
            </span>
          </Link>

          <nav
            className="header-nav"
            aria-label={dict.a11y.mainNav}
            data-i18n-aria-label="a11y.mainNav"
          >
            <Link
              to="/"
              className={isHome ? 'is-active' : undefined}
              data-i18n="nav.home"
              aria-current={isHome ? 'page' : undefined}
            >
              {dict.nav.home}
            </Link>
            <Link
              to={targetDocsHref}
              className={isDocs ? 'is-active' : undefined}
              data-i18n="nav.docsAction"
              data-docs-link
              aria-current={isDocs ? 'page' : undefined}
            >
              {dict.nav.docsAction}
            </Link>
          </nav>

          <div className="header-actions">
            <button
              type="button"
              className="btn btn-primary header-dl-btn"
              data-dl-open
              aria-label={dict.download.button}
              data-i18n-aria-label="download.button"
              onClick={openDownloadModal}
            >
              <svg
                className="header-dl-icon"
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 4v11" />
                <path d="m7 11 5 5 5-5" />
                <path d="M5 20h14" />
              </svg>
              <span className="header-dl-text" data-i18n="download.button">
                {dict.download.button}
              </span>
            </button>
            <ThemeToggle />
            <LanguageSwitcher />
          </div>
        </div>
      </div>
    </header>
  );
};

export default Header;
