import { Suspense } from "react";
import { FullWidth } from "@/components/shell";
import { LiveBooks, LiveBooksLoading } from "@/components/landing/live-books";
import { ReplayExample } from "@/components/landing/replay-example";
import { Hero, HowItWorks, LandingFooter, LandingNav, PricingAndVerdicts, SectionTitle, TwoWaysToEarn } from "@/components/landing/sections";

export default function Home() {
  return (
    <FullWidth>
    <div className="mx-auto w-full max-w-[1160px] px-5 sm:px-8">
      <LandingNav />
      <Hero />
      <ReplayExample />
      <HowItWorks />
      <TwoWaysToEarn />
      <PricingAndVerdicts />
      <section className="pt-20">
        <SectionTitle id="books" kicker="The agent's books">
          The agent runs as a business with its own account. These are its live books on Hedera, for the network picked at the top.
        </SectionTitle>
        <Suspense fallback={<LiveBooksLoading />}>
          <LiveBooks />
        </Suspense>
      </section>
      <LandingFooter />
    </div>
    </FullWidth>
  );
}
