/**
 * About Us copy. Facts only, as supplied by the founders: Borepix is a mother-and-son partnership in
 * Kearny, New Jersey. Aida Boling (Co-Founder & Clinical Lead) is an experienced Radiologic Technologist
 * and MRI Technologist. Justin Boling (Co-Founder & Creative/Technical Lead) is her son; he leads product
 * design, web development and the interactive 3D learning tools and holds no clinical credentials, so
 * none are ever printed for him.
 *
 * Nothing else is stated: no years of experience, certifications, employers, schools, ages, founding
 * dates, headcounts, photos or quotes, because none have been supplied. Product facts below match the
 * rest of the site (`src/data/products.ts`, `src/lib/site.ts`).
 */

export type FounderId = "aida-boling" | "justin-boling";

export type Founder = {
  /** Also the anchor id of the founder's card on /about and the JSON-LD `@id` fragment. */
  id: FounderId;
  name: string;
  /** Two letters for the initials avatar. No photos are used. */
  initials: string;
  role: string;
  /** Which half of the partnership this founder brings. Printed as a small tracked label. */
  side: string;
  bio: string;
  /** Heading of the short list under the bio. */
  listLabel: string;
  list: readonly string[];
  /** Structured-data facts for the Organization graph (`src/components/site/json-ld.tsx`). */
  jsonLd: {
    occupations?: readonly string[];
    knowsAbout?: readonly string[];
  };
};

export type AboutValue = {
  id: string;
  title: string;
  /** Two sentences. */
  body: string;
};

export type AboutBuild = {
  id: string;
  title: string;
  description: string;
  href: string;
  cta: string;
  /** Sold in the store. While commerce is disabled the page prints the launch note and `ctaPreview`. */
  commerce?: { ctaPreview: string };
};

export type About = {
  eyebrow: string;
  title: { lead: string; accent: string };
  lede: string;
  founders: readonly Founder[];
  story: readonly string[];
  values: readonly AboutValue[];
  builds: readonly AboutBuild[];
};

export const about = {
  eyebrow: "About Borepix",
  title: { lead: "Clinical authority. Modern tools.", accent: "One family." },
  lede: "Borepix is a mother-and-son partnership in Kearny, New Jersey. Aida Boling, an experienced Radiologic Technologist and MRI Technologist, leads the clinical side. Her son, Justin Boling, leads design, development and the interactive 3D learning tools. Together they build better educational resources for Radiologic Technologists.",
  founders: [
    {
      id: "aida-boling",
      name: "Aida Boling",
      initials: "AB",
      role: "Co-Founder & Clinical Lead",
      side: "Clinical authority",
      bio: "Aida is an experienced Radiologic Technologist and MRI Technologist, and Justin's mother. She is the clinical authority behind Borepix.",
      listLabel: "What she brings",
      list: ["Real-world clinical expertise", "Registry insight", "Hands-on imaging knowledge"],
      jsonLd: { occupations: ["Radiologic Technologist", "MRI Technologist"] },
    },
    {
      id: "justin-boling",
      name: "Justin Boling",
      initials: "JB",
      role: "Co-Founder & Creative/Technical Lead",
      side: "Interactive technology",
      bio: "Justin is Aida's son. He works on modernizing how imaging students and technologists prepare for their boards and master modality hardware.",
      listLabel: "What he leads",
      list: ["Product design", "Web development", "Interactive 3D learning tools"],
      jsonLd: { knowsAbout: ["Product design", "Web development", "Interactive 3D learning tools"] },
    },
  ],
  story: [
    "Borepix exists to build better educational resources for Radiologic Technologists. The partnership behind it is the method: clinical authority decides what matters, and modern interactive technology decides how it is taught.",
    "That is why the material goes beyond text. The workbooks pair review guides with interactive diagrams, the self-quizzes explain every answer with a full rationale, and the 3D learning tools let you explore modality hardware instead of memorizing a picture of it.",
    "The aim is to modernize how imaging students and technologists prepare for their boards and master modality hardware, while keeping the core study material open. Every workbook and self-quiz is free to read and retake.",
    "Borepix is an independent publication and is not authorized by, sponsored by, or affiliated with The American Registry of Radiologic Technologists®, which is the owner of the trademark ARRT®. Everything on the site is written by Borepix to reflect current clinical practice, and none of it is a registry exam item.",
  ],
  values: [
    {
      id: "clinical",
      title: "Clinical authority first",
      body: "Clinical direction comes from an experienced Radiologic Technologist and MRI Technologist. The material is shaped by real-world practice and registry insight.",
    },
    {
      id: "interactive",
      title: "Interactive by design",
      body: "Imaging hardware is easier to understand when you can turn it, open it and watch it work. That is what the 3D learning tools are for.",
    },
    {
      id: "free-first",
      title: "Free first",
      body: "The workbooks and self-quizzes cost nothing to read and retake. Paying for a test key is a decision about credit, not about access.",
    },
    {
      id: "neighbours",
      title: "Built where we live",
      body: "Borepix is a Kearny company and acts like one. It supports supply drives for The Hoboken Shelter, our partner shelter in Hudson County.",
    },
  ],
  builds: [
    {
      id: "workbooks",
      title: "Clinical workbooks",
      description:
        "Free review guides with interactive diagrams for MRI cross-sectional anatomy, vascular IR pathways and advanced CT protocols.",
      href: "/anatomy",
      cta: "Open the workbooks",
    },
    {
      id: "quizzes",
      title: "Self-quizzes",
      description: "Free, original questions with full rationales. One bank per workbook, retake as often as you like.",
      href: "/quizzes",
      cta: "Take a quiz",
    },
    {
      id: "hardware-3d",
      title: "Interactive 3D hardware",
      description:
        "An MRI dome you can pull apart layer by layer, and scroll-driven models of a closed-bore MRI scanner, a CT scanner and a mobile C-arm.",
      href: "/#dome",
      cta: "Explore the dome",
    },
    {
      id: "test-keys",
      title: "Official CE test keys",
      description: "Scored assessments with three attempts, 180 days to complete and a certificate on a passing submission.",
      href: "/store",
      cta: "Shop test keys",
      commerce: { ctaPreview: "Browse the catalogue" },
    },
    {
      id: "ce-library",
      title: "CE Library",
      description: "A 12-month pass to every test key, workbook and reference atlas, plus the registry-prep web app.",
      href: "/store",
      cta: "See the annual pass",
      commerce: { ctaPreview: "Browse the catalogue" },
    },
    {
      id: "mobile-app",
      title: "Mobile app",
      description: "Workbooks, quizzes and your keys on iOS and Android, offline between cases.",
      href: "/#app",
      cta: "About the app",
      commerce: { ctaPreview: "About the app" },
    },
  ],
} as const satisfies About;
