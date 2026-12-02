import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { projectRoot } from "../config/paths.js";

export interface PolicyCitation {
  source: string;
  section: string;
  excerpt: string;
  score: number;
}

export interface PolicySearchResult {
  found: boolean;
  answer: string;
  citations: PolicyCitation[];
}

interface PolicyChunk {
  source: string;
  section: string;
  text: string;
  terms: string[];
}

const stopWords = new Set([
  "a", "an", "and", "are", "at", "be", "before", "can", "do", "does",
  "for", "from", "how", "i", "in", "is", "it", "me", "my", "of", "on",
  "or", "our", "should", "the", "this", "to", "we", "what", "when", "where",
  "which", "with", "you", "your",
]);

const policyDirectory = path.join(projectRoot, "knowledge", "policies");
const policyChunks = loadPolicyChunks(policyDirectory);

export function searchPolicies(query: string, limit = 3): PolicySearchResult {
  const queryTerms = tokenize(query);
  if (queryTerms.length === 0) {
    return { found: false, answer: "Enter a policy question to search the local documents.", citations: [] };
  }

  const documentFrequency = new Map<string, number>();
  for (const term of new Set(queryTerms)) {
    documentFrequency.set(
      term,
      policyChunks.filter((chunk) => chunk.terms.includes(term)).length,
    );
  }

  const ranked = policyChunks
    .map((chunk) => {
      let score = 0;
      for (const term of queryTerms) {
        const count = chunk.terms.filter((candidate) => candidate === term).length;
        if (count > 0) {
          const idf = Math.log(1 + policyChunks.length / (1 + (documentFrequency.get(term) ?? 0)));
          score += idf * (1 + Math.log(count));
        }
      }
      return { chunk, score };
    })
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, Math.max(1, Math.min(limit, 5)));

  const citations = ranked.map(({ chunk, score }) => ({
    source: chunk.source,
    section: chunk.section,
    excerpt: chunk.text.slice(0, 650),
    score: Number(score.toFixed(3)),
  }));

  if (citations.length === 0) {
    return {
      found: false,
      answer: "No matching passage was found in the local policy documents. Do not infer a policy from this search.",
      citations: [],
    };
  }

  return {
    found: true,
    answer: citations
      .map((citation) => `${citation.section}: ${citation.excerpt}`)
      .join("\n\n"),
    citations,
  };
}

function loadPolicyChunks(directory: string): PolicyChunk[] {
  const files = readdirSync(directory).filter((file) => file.endsWith(".md")).sort();
  return files.flatMap((file) => {
    const content = readFileSync(path.join(directory, file), "utf8");
    const sections = content.split(/(?=^##\s+)/m);
    return sections.flatMap((sectionText) => {
      const heading = /^#{1,2}\s+(.+)$/m.exec(sectionText)?.[1] ?? file.replace(/\.md$/, "");
      const text = sectionText.replace(/^#{1,2}\s+.+$/m, "").trim();
      if (!text) return [];
      return [{
        source: path.posix.join("knowledge", "policies", file),
        section: heading,
        text,
        terms: tokenize(text),
      }];
    });
  });
}

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .match(/[a-z0-9]+/g)
    ?.filter((term) => term.length > 1 && !stopWords.has(term)) ?? [];
}
