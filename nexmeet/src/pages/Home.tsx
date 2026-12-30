import { Link } from "react-router-dom";
import {
  ArrowRight,
  AudioLines,
  Bot,
  Check,
  Disc,
  Languages,
  Video
} from "lucide-react";
import Brand from "../components/Brand";
import LanguageSelector from "../components/LanguageSelector";
import { useAuth } from "../contexts/AuthContext";
import { useLanguage } from "../contexts/LanguageContext";

const FOUNDERS = [
  {
    name: "Nikhil Vankala",
    role: "Founder & CEO",
    initials: "NV",
    linkedin: "https://www.linkedin.com/in/nikhil-vankala/"
  },
  {
    name: "T Subham Patro",
    role: "Co-Founder & CTO",
    initials: "SP",
    linkedin: "https://www.linkedin.com/in/krazatec/"
  }
] as const;

function LinkedInGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" focusable="false">
      <path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 9h4v12H3zM10 9h3.8v1.7h.05c.53-.95 1.83-1.95 3.76-1.95C21.3 8.75 22 11 22 14.1V21h-4v-6.1c0-1.45-.03-3.32-2.05-3.32-2.05 0-2.36 1.58-2.36 3.21V21h-3.6z" />
    </svg>
  );
}

export default function Home() {
  const { user } = useAuth();
  const { t } = useLanguage();

  return (
    <div className="marketing">
      {/* Navigation */}
      <nav className="nav container">
        <Brand showTagline />
        <div className="nav-links">
          <a href="#features">{t("nav_features")}</a>
          <a href="#about">{t("nav_about")}</a>
        </div>
        <div className="nav-actions">
          <LanguageSelector />
          {user ? (
            <Link className="button primary small-button" to="/app">
              {t("nav_dashboard")} <ArrowRight size={16} />
            </Link>
          ) : (
            <>
              <Link className="nav-login" to="/auth">
                {t("nav_signin")}
              </Link>
              <Link className="button primary small-button" to="/auth">
                {t("nav_getstarted")} <ArrowRight size={16} />
              </Link>
            </>
          )}
        </div>
      </nav>

      {/* Hero Section */}
      <section className="hero container">
        <div className="hero-copy">
          <div className="pill">
            <span className="status-dot" /> {t("hero_pill")}
          </div>

          <h1>
            {t("hero_title_1")}
            <br />
            <span className="gradient-highlight">{t("hero_title_2")}</span>
          </h1>

          <p className="hero-description">{t("hero_desc")}</p>

          {/* 4 Feature Badges from the Image */}
          <div className="hero-feature-ribbon">
            <div className="ribbon-item">
              <div className="ribbon-icon">
                <Video size={17} />
              </div>
              <span>{t("badge_video")}</span>
            </div>
            <div className="ribbon-divider" />
            <div className="ribbon-item">
              <div className="ribbon-icon">
                <Languages size={17} />
              </div>
              <span>{t("badge_subtitles")}</span>
            </div>
            <div className="ribbon-divider" />
            <div className="ribbon-item">
              <div className="ribbon-icon">
                <Bot size={17} />
              </div>
              <span>{t("badge_ai")}</span>
            </div>
            <div className="ribbon-divider" />
            <div className="ribbon-item">
              <div className="ribbon-icon">
                <Disc size={17} />
              </div>
              <span>{t("badge_recording")}</span>
            </div>
          </div>

          <div className="hero-actions">
            <Link className="button primary" to={user ? "/app" : "/auth"}>
              {t("hero_start")} <ArrowRight size={18} />
            </Link>
            <a className="button secondary" href="#demo">
              {t("hero_explore")}
            </a>
          </div>

          <div className="hero-trust">
            <div className="avatar-stack">
              <i>A</i>
              <i>N</i>
              <i>J</i>
              <i>+</i>
            </div>
            <span>{t("hero_built")}</span>
          </div>
        </div>

        {/* Hero Visual Mockup from the Picture */}
        <div className="hero-art hero-art-aurora">
          <div className="art-glow" />

          <div className="laptop-showcase-wrap">
            {/* Laptop Device */}
            <div className="laptop-device">
              <div className="laptop-screen">
                <div className="laptop-webcam">
                  <span className="cam-dot" />
                  <span className="cam-light" />
                </div>

                <div className="laptop-meeting-grid">
                  <div className="laptop-video-tile tile-1">
                    <img
                      src="https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=400&q=80"
                      alt="Alex"
                      className="tile-img"
                      loading="lazy"
                    />
                    <div className="tile-name">Alex Morgan</div>
                    <div className="tile-speaking-indicator">
                      <AudioLines size={12} />
                    </div>
                  </div>
                  <div className="laptop-video-tile tile-2">
                    <img
                      src="https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=400&q=80"
                      alt="Sam"
                      className="tile-img"
                      loading="lazy"
                    />
                    <div className="tile-name">Sam Kim</div>
                  </div>
                  <div className="laptop-video-tile tile-3">
                    <img
                      src="https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=400&q=80"
                      alt="Jamie"
                      className="tile-img"
                      loading="lazy"
                    />
                    <div className="tile-name">Jamie Reed</div>
                  </div>
                  <div className="laptop-video-tile tile-4">
                    <img
                      src="https://images.unsplash.com/photo-1580489944761-15a19d654956?auto=format&fit=crop&w=400&q=80"
                      alt="Priya"
                      className="tile-img"
                      loading="lazy"
                    />
                    <div className="tile-name">Priya Sharma</div>
                  </div>
                </div>

                {/* Live Captions Floating Pill on Laptop Bottom */}
                <div className="laptop-captions-pill">
                  <span className="cc-badge">CC</span>
                  <div className="captions-text-wrap">
                    <b>{t("live_captions_title")}</b>
                    <span className="captions-scripts">हिन्दी · తెలుగు · தமிழ் · বাংলা · ...</span>
                  </div>
                </div>
              </div>

              {/* Laptop Keyboard Base */}
              <div className="laptop-base">
                <div className="laptop-notch" />
              </div>
            </div>

            {/* Floating Glass AI Summary Card (Right side) */}
            <div className="floating-ai-card">
              <div className="ai-card-glow" />
              <div className="ai-card-header">
                <img
                  src="/assets/app-icon-clean.png?v=2"
                  alt="AuraClave"
                  className="ai-card-logo"
                />
                <span className="ai-card-title">{t("ai_summary_title")}</span>
              </div>
              <ul className="ai-card-items">
                <li>
                  <span className="check-badge">
                    <Check size={12} strokeWidth={3} />
                  </span>
                  <span>{t("ai_item_1")}</span>
                </li>
                <li>
                  <span className="check-badge">
                    <Check size={12} strokeWidth={3} />
                  </span>
                  <span>{t("ai_item_2")}</span>
                </li>
                <li>
                  <span className="check-badge">
                    <Check size={12} strokeWidth={3} />
                  </span>
                  <span>{t("ai_item_3")}</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* Feature Strip Section with 4 Pillars */}
      <section className="feature-strip container" id="features">
        <div className="section-heading">
          <div className="eyebrow">MADE FOR MOMENTUM</div>
          <h2>
            Everything clicks
            <br />
            when you connect.
          </h2>
          <p>Simple tools that keep your team in the conversation across every language.</p>
        </div>
        <div className="feature-grid">
          <article className="feature-card">
            <div className="feature-icon blue">
              <Video />
            </div>
            <h3>{t("feat_hd_title")}</h3>
            <p>{t("feat_hd_desc")}</p>
          </article>
          <article className="feature-card">
            <div className="feature-icon violet">
              <Languages />
            </div>
            <h3>{t("feat_screen_title")}</h3>
            <p>{t("feat_screen_desc")}</p>
          </article>
          <article className="feature-card">
            <div className="feature-icon cyan">
              <Bot />
            </div>
            <h3>{t("feat_chat_title")}</h3>
            <p>{t("feat_chat_desc")}</p>
          </article>
          <article className="feature-card">
            <div className="feature-icon green">
              <Disc />
            </div>
            <h3>{t("feat_fast_title")}</h3>
            <p>{t("feat_fast_desc")}</p>
          </article>
        </div>
      </section>

      {/* About */}
      <section className="about-strip container" id="about">
        <div className="section-heading">
          <div className="eyebrow">ABOUT AURACLAVE</div>
          <h2>
            Built for the rooms
            <br />
            the big tools overlook.
          </h2>
          <p>
            AuraClave is a video meeting and collaboration platform for tuition and coaching
            centres and small IT teams &mdash; places that need dependable meetings and
            recordings, and will never buy a per-seat enterprise plan.
          </p>
        </div>

        <div className="about-grid">
          <article className="about-panel">
            <h3>What we do</h3>
            <p>
              A meeting is only half the value. The other half is what remains afterwards for
              the people who could not attend. AuraClave is built around that: every session
              leaves behind a recording, a summary and the decisions taken, available to
              everyone who belonged in the room.
            </p>
            <p>
              Captions and a multilingual interface mean a class does not have to happen in
              one language to be understood in another.
            </p>
          </article>

          <article className="about-panel">
            <h3>What you get</h3>
            <ul className="about-list">
              <li>Video meetings with live speech captions</li>
              <li>Recordings shared with everyone who had access</li>
              <li>View-only live streaming</li>
              <li>Polls and Q&amp;A with server-enforced anonymity</li>
              <li>AI meeting summaries and action items</li>
              <li>Google Calendar and Drive integration</li>
              <li>Workspaces for a team or a batch</li>
              <li>Chat, tasks and meeting history</li>
            </ul>
          </article>

          <article className="about-panel">
            <h3>Who it is for</h3>
            <ul className="about-list">
              <li>Tuition and coaching centres</li>
              <li>Trainers and independent educators</li>
              <li>Small and mid-sized IT teams</li>
              <li>Anyone who loses time to a missed session</li>
            </ul>
            <h3 className="about-subhead">Get in touch</h3>
            <p className="about-contact">
              <a href="mailto:nikhilofficial1324@gmail.com">nikhilofficial1324@gmail.com</a>
              <a
                href="https://www.linkedin.com/company/auraclave/"
                target="_blank"
                rel="noreferrer noopener"
              >
                AuraClave on LinkedIn
              </a>
            </p>
          </article>
        </div>
      </section>

      {/* Team */}
      <section className="team-strip container" id="team">
        <div className="section-heading">
          <div className="eyebrow">WHO IS BUILDING THIS</div>
          <h2>
            The people
            <br />
            behind AuraClave.
          </h2>
          <p>A small team building in the open. Say hello.</p>
        </div>
        <div className="team-grid">
          {FOUNDERS.map((person) => (
            <a
              key={person.name}
              className="team-card"
              href={person.linkedin}
              target="_blank"
              rel="noreferrer noopener"
            >
              <span className="team-avatar" aria-hidden="true">
                {person.initials}
              </span>
              <span className="team-identity">
                <strong>{person.name}</strong>
                <span className="team-role">{person.role}</span>
              </span>
              <span className="team-linkedin" aria-hidden="true">
                <LinkedInGlyph />
              </span>
              <span className="sr-only">LinkedIn profile of {person.name}</span>
            </a>
          ))}
        </div>
      </section>

      {/* Bottom CTA */}
      <section className="bottom-cta container">
        <div>
          <div className="eyebrow">CONNECT WITHOUT LIMITS</div>
          <h2>
            Bring everyone
            <br />
            into the room.
          </h2>
        </div>
        <Link className="button primary" to={user ? "/app" : "/auth"}>
          {t("nav_getstarted")} <ArrowRight size={18} />
        </Link>
      </section>

      {/* Footer */}
      <footer className="footer container">
        <Brand small showTagline />
        <span>© {new Date().getFullYear()} AuraClave. Made for meaningful conversations.</span>
        <span className="footer-status">
          <Check size={14} /> All systems ready
        </span>
      </footer>
    </div>
  );
}
