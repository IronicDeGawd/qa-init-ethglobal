import { Suspense } from "react";
import { FullWidth } from "@/components/shell";
import { HeroBand } from "@/components/landing/hero-band";
import { LiveBooks, LiveBooksLoading } from "@/components/landing/live-books";
import { ReplayExample } from "@/components/landing/replay-example";
import { FlowStrip, GetStarted, Hero, HowItWorks, LandingFooter, PricingAndVerdicts, SeeAVerdict, TwoWaysToEarn } from "@/components/landing/sections";

export default function Home() {
  return (
    <FullWidth>
      <HeroBand />
      <div className="mx-auto w-full max-w-[1200px] px-5 sm:px-8">
        <Hero />
        <Suspense fallback={<LiveBooksLoading />}>
          <LiveBooks />
        </Suspense>
        <FlowStrip />
        <HowItWorks />
        <SeeAVerdict>
          <ReplayExample />
        </SeeAVerdict>
        <TwoWaysToEarn />
        <PricingAndVerdicts />
        <GetStarted />
        <LandingFooter />
      </div>
    </FullWidth>
  );
}
