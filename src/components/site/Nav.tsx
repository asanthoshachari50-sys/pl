import { Link } from "@tanstack/react-router";
import { motion, useScroll, useSpring } from "motion/react";

export function Nav() {
  const { scrollYProgress } = useScroll();
  const x = useSpring(scrollYProgress, { stiffness: 120, damping: 30 });
  return (
    <>
      <motion.div
        style={{ scaleX: x }}
        className="fixed inset-x-0 top-0 z-[60] h-[2px] origin-left bg-primary"
      />
      <motion.header
        initial={{ y: -40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
        className="fixed inset-x-0 top-4 z-50 mx-auto flex w-[min(94%,960px)] items-center justify-between rounded-full border border-border bg-background/70 px-5 py-2.5 backdrop-blur-xl"
      >
        <Link to="/" className="flex items-center gap-2 font-display text-2xl italic">
          <span className="inline-block size-3 rounded-full bg-primary shadow-glow" />
          PromptLens
        </Link>
        <nav className="flex items-center gap-1 text-sm">
          {[{ to: "/library", label: "Library" }].map((l) => (
            <Link
              key={l.to}
              to={l.to}
              className="hidden rounded-full px-4 py-2 text-muted-foreground transition-colors hover:text-foreground sm:inline-block"
              activeProps={{ className: "text-foreground" }}
            >
              {l.label}
            </Link>
          ))}
          <Link
            to="/studio"
            className="rounded-full bg-primary px-4 py-2 font-semibold text-primary-foreground transition-transform hover:scale-105"
          >
            Get a prompt
          </Link>
        </nav>
      </motion.header>
    </>
  );
}

export function Footer() {
  return (
    <footer className="flex items-center justify-center gap-2.5 border-t border-border px-4 py-10 text-white sm:gap-3">
      <svg
        aria-hidden="true"
        viewBox="0 0 62 30"
        className="w-8 shrink-0 sm:w-10"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M2 27 17 6 31 26 45 6 60 27 M14 27 21 17 M41 17 48 27 M24 8 31 2 38 8" />
      </svg>
      <span className="text-xs font-bold tracking-[0.2em] sm:text-sm">MAARA STUDIOS</span>
    </footer>
  );
}
