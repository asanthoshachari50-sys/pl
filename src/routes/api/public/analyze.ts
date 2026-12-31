import { createFileRoute } from "@tanstack/react-router";
import { handleAnalyzeRequest } from "@/lib/server/analyze.server";

export const Route = createFileRoute("/api/public/analyze")({
  server: {
    handlers: {
      POST: ({ request }) => handleAnalyzeRequest(request),
    },
  },
});
