import { useLocation } from "wouter";
import { ArrowLeft, Shield, FileText, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

type LegalKind = "terms" | "privacy";

const LAST_UPDATED = "January 15, 2026";

const TERMS_SECTIONS = [
  {
    title: "1. Acceptance of Terms",
    body: [
      "By creating an account, signing in, or using InfonexAgent (the \"Service\") you agree to be bound by these Terms of Service and by our Privacy Policy.",
      "If you do not agree with any part of these Terms, you may not use the Service.",
    ],
  },
  {
    title: "2. Your Account",
    body: [
      "You are responsible for maintaining the security of the account you sign in with and for all activity that happens under it. Notify us promptly if you suspect any unauthorized use.",
      "You must be at least 13 years old to use InfonexAgent. If you are using the Service on behalf of an organization, you represent that you have authority to accept these Terms on its behalf.",
    ],
  },
  {
    title: "3. Acceptable Use",
    body: [
      "You agree not to use the Service to build, host, or distribute anything unlawful, harmful, deceptive, or that infringes on someone else's rights.",
      "You will not attempt to disrupt, reverse engineer, or gain unauthorized access to any part of the Service. Automated scraping, credential stuffing, or abuse of AI generation is not allowed.",
    ],
  },
  {
    title: "4. Your Content",
    body: [
      "You own the code, prompts, files, and other content you create using InfonexAgent. You grant us a limited license to store, process, and display that content so we can operate the Service for you.",
      "You are solely responsible for the projects you generate and deploy. Review generated code before shipping it to production or sharing it publicly.",
    ],
  },
  {
    title: "5. AI Output",
    body: [
      "InfonexAgent uses AI models to generate code, plans, and other output. AI output can be inaccurate, incomplete, or occasionally reflect biases in training data.",
      "You are responsible for validating AI-generated output before relying on it. We provide no warranty that AI output is fit for a particular purpose.",
    ],
  },
  {
    title: "6. Plans, Payments, and Refunds",
    body: [
      "Paid plans grant access to higher usage limits and advanced capabilities. Fees are billed in advance for the plan period you select.",
      "Unless required by law, fees are non-refundable. You can cancel a paid plan at any time; access continues until the end of the current billing period.",
    ],
  },
  {
    title: "7. Termination",
    body: [
      "You may stop using the Service at any time. We may suspend or terminate accounts that violate these Terms or that pose risk to other users or to the Service.",
      "Upon termination, we may delete your projects and associated data after a reasonable grace period.",
    ],
  },
  {
    title: "8. Disclaimers",
    body: [
      "The Service is provided \"as is\" and \"as available\" without warranties of any kind, whether express or implied.",
      "We do not guarantee uninterrupted availability, error-free operation, or that the Service will meet your specific requirements.",
    ],
  },
  {
    title: "9. Limitation of Liability",
    body: [
      "To the maximum extent permitted by law, InfonexAgent and its affiliates will not be liable for any indirect, incidental, special, consequential, or punitive damages arising from your use of the Service.",
      "Our total liability for any claim will not exceed the amount you paid for the Service in the twelve months before the claim arose, or one hundred US dollars, whichever is greater.",
    ],
  },
  {
    title: "10. Changes to These Terms",
    body: [
      "We may update these Terms from time to time. If a change is material we will notify you through the Service or by email before it takes effect.",
      "Continuing to use InfonexAgent after a change means you accept the updated Terms.",
    ],
  },
  {
    title: "11. Contact",
    body: [
      "Questions about these Terms? Reach us at support@infonex.tech.",
    ],
  },
];

const PRIVACY_SECTIONS = [
  {
    title: "1. What We Collect",
    body: [
      "Account details you provide when signing in, such as your name, email address, and profile photo from your identity provider (Google).",
      "Content you create with the Service — prompts, files, projects, chat messages, and workflow settings.",
      "Basic usage data — page views, feature usage, and error reports — used to keep the Service reliable and improve it.",
    ],
  },
  {
    title: "2. How We Use Your Information",
    body: [
      "To operate the Service, save your projects, and let you resume work across devices.",
      "To provide AI features — your prompts, attached files, and relevant project context may be sent to AI model providers so they can generate a response.",
      "To communicate service updates, respond to support requests, and prevent abuse.",
    ],
  },
  {
    title: "3. AI Model Providers",
    body: [
      "InfonexAgent uses third-party AI providers to generate responses. Content you send in a chat may be forwarded to those providers under their processing agreements.",
      "We do not sell your content, and we do not use your private project content to train models for other customers.",
    ],
  },
  {
    title: "4. Sharing",
    body: [
      "We share information with service providers who help us run the platform — hosting, analytics, error monitoring, payments, and email delivery. These providers only access what they need to do their job.",
      "We do not sell your personal information. We may disclose information if required by law or to protect the rights and safety of users and the Service.",
    ],
  },
  {
    title: "5. Data Retention",
    body: [
      "We keep your account and projects for as long as your account is active. You can delete a project at any time from the Projects screen.",
      "Some information may be retained for legal, security, or backup reasons for a limited period after deletion.",
    ],
  },
  {
    title: "6. Security",
    body: [
      "We use industry-standard measures — encryption in transit, access controls, and audit logging — to protect your data.",
      "No system is perfectly secure. If you become aware of a vulnerability or suspicious activity please contact us right away.",
    ],
  },
  {
    title: "7. Your Choices",
    body: [
      "You can view and update your profile from Account. You can request deletion of your account and associated data by contacting support.",
      "Depending on where you live, you may have additional rights under applicable data protection laws — including access, correction, portability, and objection to certain processing.",
    ],
  },
  {
    title: "8. Children",
    body: [
      "InfonexAgent is not directed to children under 13. We do not knowingly collect personal information from anyone under 13.",
    ],
  },
  {
    title: "9. International Users",
    body: [
      "Your information may be processed in countries other than where you live. Where required by law we use appropriate safeguards for cross-border transfers.",
    ],
  },
  {
    title: "10. Changes to This Policy",
    body: [
      "We may update this Privacy Policy. Material changes will be highlighted in the Service or via email before they take effect.",
    ],
  },
  {
    title: "11. Contact",
    body: [
      "Reach us with privacy questions at privacy@infonex.tech.",
    ],
  },
];

export function TermsPage() {
  return <LegalLayout kind="terms" />;
}

export function PrivacyPage() {
  return <LegalLayout kind="privacy" />;
}

function LegalLayout({ kind }: { kind: LegalKind }) {
  const [, navigate] = useLocation();
  const isTerms = kind === "terms";
  const title = isTerms ? "Terms of Service" : "Privacy Policy";
  const summary = isTerms
    ? "The rules for using InfonexAgent — what you can expect from us, and what we expect from you."
    : "How we handle the data you share with InfonexAgent, and what choices you have.";
  const sections = isTerms ? TERMS_SECTIONS : PRIVACY_SECTIONS;
  const Icon = isTerms ? FileText : Shield;
  const otherLabel = isTerms ? "Privacy Policy" : "Terms of Service";
  const otherPath = isTerms ? "/privacy" : "/terms";

  return (
    <div className="min-h-screen bg-background bg-hero-glow">
      <div className="sticky top-0 z-20 border-b border-border/60 surface-glass">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-12 flex items-center justify-between">
          <button
            onClick={() => navigate("/features")}
            className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground hover:text-foreground transition-colors"
            data-testid="button-back-features"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </button>
          <div className="flex items-center gap-1.5 text-[13px] font-semibold tracking-tight">
            <Sparkles className="h-4 w-4 text-primary" />
            InfonexAgent
          </div>
        </div>
      </div>

      <div className="max-w-3xl mx-auto px-4 sm:px-6 pb-16">
        <div className="relative overflow-hidden rounded-2xl border border-border/70 surface-elevated p-6 sm:p-10 mt-6 sm:mt-10 mb-8">
          <div className="absolute inset-0 bg-gradient-to-br from-primary/10 via-transparent to-transparent pointer-events-none" />
          <div className="relative">
            <div className="inline-flex items-center justify-center h-12 w-12 rounded-xl bg-primary/15 ring-1 ring-primary/20 text-primary mb-4">
              <Icon className="h-6 w-6" />
            </div>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-2 bg-gradient-to-b from-foreground to-foreground/75 bg-clip-text text-transparent">
              {title}
            </h1>
            <p className="text-[14px] sm:text-[15px] text-muted-foreground max-w-2xl leading-relaxed">
              {summary}
            </p>
            <p className="mt-4 text-[11px] uppercase tracking-[0.14em] font-medium text-muted-foreground/70">
              Last updated · {LAST_UPDATED}
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-border/70 bg-card p-6 sm:p-8 space-y-7">
          {sections.map((s) => (
            <section key={s.title}>
              <h2 className="text-[15px] sm:text-[16px] font-semibold tracking-tight mb-2.5">
                {s.title}
              </h2>
              <div className="space-y-2.5">
                {s.body.map((p, i) => (
                  <p
                    key={i}
                    className="text-[13.5px] sm:text-[14px] leading-relaxed text-muted-foreground"
                  >
                    {p}
                  </p>
                ))}
              </div>
            </section>
          ))}
        </div>

        <div className="mt-8 rounded-xl border border-border/70 bg-card p-5 flex items-center justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold tracking-tight">
              Also read
            </div>
            <div className="text-[12.5px] text-muted-foreground">
              {otherLabel}
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate(otherPath)}
            data-testid={`link-${isTerms ? "privacy" : "terms"}`}
          >
            Open
          </Button>
        </div>

        <p className="text-center text-[11px] text-muted-foreground/60 mt-8">
          © {new Date().getFullYear()} InfonexAgent · A product of Jai Mata Di Construction
          <br />
          Developed By Ansh
        </p>
      </div>
    </div>
  );
}
