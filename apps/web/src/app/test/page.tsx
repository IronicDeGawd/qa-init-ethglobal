import type { Metadata } from "next";
import { TesterHome } from "@/components/tester/tester-home";

export const metadata: Metadata = {
  title: "Test and earn | qa-init",
  description: "Test real web apps and earn USDC on Hedera when an AI agent confirms your bug, or for genuine sessions of use.",
};

export default function TestPage() {
  return (
    <main className="mx-auto w-full max-w-[1180px] px-4 py-8 sm:px-7">
      <TesterHome />
    </main>
  );
}
