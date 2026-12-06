import { Suspense } from "react";
import type { Metadata } from "next";
import { AgentBooks } from "@/components/books/agent-books";
import { Loading } from "@/components/books/live";
import { Card } from "@/components/ui";

export const metadata: Metadata = {
  title: "Agent books | qa-init",
  description: "The qa-init agent's revenue, costs and profit on Hedera, live, with a HashScan link for every entry.",
};

export default function BooksPage() {
  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-8 sm:px-7">
      {/* The books follow ?net=, which is only known in the browser on this prerendered page. */}
      <Suspense
        fallback={
          <Card>
            <Loading>Loading the agent&apos;s books.</Loading>
          </Card>
        }
      >
        <AgentBooks />
      </Suspense>
    </div>
  );
}
