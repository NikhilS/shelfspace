import {useAuth} from '../stores/authStore';
import {Link, Navigate} from 'react-router-dom';
import {motion} from 'motion/react';
import {ArrowRight, BookOpen, Library, Camera, Compass} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {BookLoader} from '../components/book/BookLoader';
import {SkipToContentLink} from '../components/layout/SkipToContentLink';
import {preloadRouteChunk} from '../lib/routePreload';

import {HeroShowcaseCard} from './marketing/HeroShowcaseCard';
import {DimensionsBento} from './marketing/DimensionsBento';

export function Login() {
  const {user, isAuthReady, signIn} = useAuth();

  if (!isAuthReady) {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="min-h-screen flex flex-col items-center justify-center bg-background text-on-background focus:outline-none"
      >
        <BookLoader
          size="lg"
          className="mb-4 animate-in fade-in zoom-in-95 duration-500"
        />
        <span className="metadata-eyebrow text-on-surface-variant animate-pulse">
          Opening your shelves...
        </span>
      </main>
    );
  }

  if (user) {
    return <Navigate to="/" />;
  }

  return (
    <div className="bg-background text-on-background font-body-md text-body-md antialiased selection:bg-primary/20 selection:text-primary min-h-screen flex flex-col overflow-x-hidden">
      <SkipToContentLink />
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 w-full z-30 bg-background/92 backdrop-blur-xl border-b border-outline-variant/60 transition-all">
        <div className="flex justify-between items-center h-16 px-4 sm:px-6 lg:px-8 w-full max-w-[1280px] mx-auto gap-8">
          <span className="font-brand italic text-2xl sm:text-[28px] font-bold tracking-tight text-primary leading-none select-none whitespace-nowrap shrink-0">
            book(ish)
          </span>

          <nav
            aria-label="Marketing navigation"
            className="flex items-center gap-5 sm:gap-7 text-xs sm:text-sm font-sans font-medium text-on-surface-variant"
          >
            <a
              href="#features"
              className="hidden sm:inline-block hover:text-on-surface hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Features
            </a>
            <a
              href="#automation-api"
              className="hidden md:inline-block hover:text-on-surface hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Automation
            </a>
            <Link
              to="/developers"
              onMouseEnter={() => preloadRouteChunk('developers')}
              onFocus={() => preloadRouteChunk('developers')}
              className="hover:text-on-surface hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              API Guide
            </Link>
          </nav>

          <div className="flex items-center shrink-0">
            <Button
              type="button"
              onClick={signIn}
              variant="editorial"
              className="bg-primary text-on-primary hover:bg-primary/90 font-sans text-xs sm:text-sm font-semibold px-4 sm:px-5 rounded-lg shadow-elevation-1 whitespace-nowrap shrink-0"
            >
              <span>Sign In</span>
              <ArrowRight className="w-4 h-4 ml-1.5" />
            </Button>
          </div>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="flex-grow flex flex-col items-center w-full focus:outline-none"
      >
        {/* SECTION 1: HERO + INTERACTIVE MINI BENTO PREVIEW */}
        <section className="w-full max-w-[1200px] px-6 sm:px-12 pt-12 sm:pt-18 pb-14 sm:pb-20 flex flex-col items-center text-center">
          <motion.div
            initial={{opacity: 0, y: 12}}
            animate={{opacity: 1, y: 0}}
            transition={{duration: 0.35, ease: [0.22, 1, 0.36, 1]}}
            className="flex flex-col items-center w-full"
          >
            <span className="metadata-eyebrow text-tertiary mb-3">
              A Quiet Sanctuary for Readers &amp; Collectors
            </span>

            {/* Crisp Geometric Display Headline */}
            <h1 className="font-serif text-4xl sm:text-5xl lg:text-[56px] font-bold text-on-surface leading-[1.08] tracking-tight max-w-3xl [text-wrap:balance]">
              Your physical bookshelves and your reading life,{' '}
              <span className="text-tertiary">finally in the same room.</span>
            </h1>

            {/* Crisp Subtitle */}
            <p className="font-sans text-base sm:text-lg text-on-surface-variant max-w-2xl leading-relaxed mt-5">
              Catalog the books on your shelves at home and track everything
              you’re reading, borrowing, or saving for later—with 1-click
              search, shelf photo scanning, and visual maps of your books.
            </p>

            {/* Primary CTA + Quick Capability Strip */}
            <div className="mt-7 flex flex-col sm:flex-row items-center gap-3">
              <Button
                type="button"
                onClick={signIn}
                variant="editorial"
                size="lg"
                className="bg-primary text-on-primary hover:bg-primary/90 h-11 px-6 rounded-lg font-sans text-sm font-semibold flex items-center gap-2 shadow-elevation-2 whitespace-nowrap shrink-0"
              >
                <span>Enter Your Reading Room</span>
                <ArrowRight className="w-4 h-4" />
              </Button>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 mt-7 text-xs text-on-surface-variant font-sans font-medium">
              <span className="inline-flex items-center gap-1.5">
                <Library className="w-3.5 h-3.5 text-tertiary" />
                Physical libraries + personal reading list
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5 text-tertiary" />
                Search, barcode scan &amp; shelf camera
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-tertiary" />
                3D stack, constellations, map &amp; timeline
              </span>
            </div>

            {/* Interactive Mini App Bento Showcase */}
            <HeroShowcaseCard />
          </motion.div>
        </section>

        {/* SECTION 2: VISUAL 4-CARD FEATURE BENTO GRID */}
        <div id="features" className="w-full scroll-mt-20">
          <DimensionsBento />
        </div>

        {/* SECTION 3: PUBLIC STAGING API & AGENT AUTOMATION CALLOUT */}
        <section
          id="automation-api"
          className="w-full py-14 sm:py-18 border-t border-outline-variant/50 scroll-mt-20"
        >
          <div className="max-w-[1120px] mx-auto px-6 sm:px-12">
            <div className="bento-card rounded-2xl p-7 sm:p-10 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
              <div className="max-w-2xl">
                <div className="flex flex-wrap items-center gap-2 text-xs font-sans font-medium text-on-surface-variant">
                  <span className="text-tertiary font-semibold">
                    Public OAuth 2.0 API
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>OpenAPI 3.1</span>
                  <span aria-hidden="true">·</span>
                  <span>Agent-Ready Markdown</span>
                </div>
                <h2 className="font-serif text-2xl sm:text-3xl font-bold text-on-surface tracking-tight mt-2 [text-wrap:balance]">
                  Buy books online? Let your agent stage them from your purchase
                  emails.
                </h2>
                <p className="font-sans text-sm sm:text-base text-on-surface-variant leading-relaxed mt-2.5">
                  Point Claude Code, Cursor, or an inbox script at our public
                  API guide to push newly purchased books into your Staging
                  Queue—complete with automatic cover lookup, duplicate checks,
                  and 1-click human approval.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end gap-3 shrink-0">
                <Link
                  to="/developers"
                  onMouseEnter={() => preloadRouteChunk('developers')}
                  onFocus={() => preloadRouteChunk('developers')}
                  className="inline-flex items-center justify-center gap-2 h-11 px-5 rounded-lg border border-outline-variant bg-surface-container-lowest hover:bg-surface-container text-on-surface font-sans text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Getting Started with the API</span>
                  <ArrowRight className="w-4 h-4 text-tertiary" />
                </Link>
                <span className="font-mono text-xs text-on-surface-variant">
                  /developers · /llms.txt · /api/v1/openapi.json
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 4: CLOSING SIGN-IN CTA */}
        <section className="w-full py-16 sm:py-20 border-t border-outline-variant/50">
          <div className="max-w-3xl mx-auto px-6 sm:px-12">
            <div className="bento-card rounded-2xl p-8 sm:p-11 text-center shadow-elevation-2 flex flex-col items-center">
              <div className="w-11 h-11 rounded-xl bg-surface-container border border-outline-variant/60 flex items-center justify-center text-tertiary mb-4">
                <BookOpen className="w-5 h-5" />
              </div>
              <h2 className="font-serif text-2xl sm:text-3xl font-bold text-on-surface tracking-tight [text-wrap:balance]">
                Start your first shelf in 30 seconds.
              </h2>
              <p className="font-sans text-sm sm:text-base text-on-surface-variant max-w-md mt-2.5 leading-relaxed">
                Sign in with Google to track what you’re reading right now,
                search for a book, or snap a photo of a bookshelf.
              </p>
              <div className="mt-6">
                <Button
                  type="button"
                  onClick={signIn}
                  variant="editorial"
                  size="lg"
                  className="bg-primary text-on-primary hover:bg-primary/90 h-11 px-7 rounded-lg font-sans text-sm font-semibold flex items-center gap-2 shadow-elevation-1 whitespace-nowrap shrink-0"
                >
                  <span>Get Started</span>
                  <ArrowRight className="w-4 h-4" />
                </Button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Minimal Footer */}
      <footer className="py-8 border-t border-outline-variant/50 bg-surface-container-low/50">
        <div className="max-w-[1280px] mx-auto px-6 sm:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs font-sans text-on-surface-variant">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
            <span className="font-brand italic text-lg font-bold text-primary leading-none">
              book(ish)
            </span>
            <span className="text-outline-variant" aria-hidden="true">
              ·
            </span>
            <span>For people who love their bookshelves</span>
            <span className="text-outline-variant" aria-hidden="true">
              ·
            </span>
            <Link
              to="/developers"
              className="hover:text-on-surface underline-offset-4 hover:underline transition-colors"
            >
              Getting Started with the API
            </Link>
            <span className="text-outline-variant" aria-hidden="true">
              ·
            </span>
            <a
              href="/llms.txt"
              className="hover:text-on-surface underline-offset-4 hover:underline transition-colors"
            >
              llms.txt
            </a>
          </div>
          <span className="font-mono tabular-nums">
            © {new Date().getFullYear()} book(ish)
          </span>
        </div>
      </footer>
    </div>
  );
}
