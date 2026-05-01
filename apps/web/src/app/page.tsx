import Link from "next/link";

export default function Home() {
  return (
    <div className="max-w-2xl mx-auto text-center py-24">
      <h1 className="text-4xl font-bold text-gray-900 mb-4">🏥 HealOS Bench</h1>
      <p className="text-lg text-gray-500 mb-8">
        LLM evaluation harness for structured clinical data extraction
      </p>
      <div className="flex gap-4 justify-center">
        <Link
          href="/runs"
          className="px-6 py-3 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition"
        >
          View Runs
        </Link>
        <Link
          href="/compare"
          className="px-6 py-3 border border-gray-300 rounded-lg font-medium hover:bg-gray-100 transition"
        >
          Compare Strategies
        </Link>
      </div>
    </div>
  );
}
