import type { Metadata } from "next";
import { AgentBooks } from "@/components/books/agent-books";

export const metadata: Metadata = {
  title: "Agent books | qa-init",
  description: "The qa-init agent's revenue, costs and profit on Hedera, live, with a HashScan link for every entry.",
};

export default function BooksPage() {
  return (
    <main className="mx-auto w-full max-w-[1180px] px-4 py-8 sm:px-7">
      <AgentBooks />
    </main>
  );
}
