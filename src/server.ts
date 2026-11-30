import express, { Request, Response } from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { randomUUID } from "node:crypto";
import fs from "fs";
import path from "path";
import {
  wikiQuery,
  wikiGetArticle,
  wikiSearchIndex,
  wikiGetGraph,
} from "./engine.js";
import { WIKI_QUERY_SYSTEM, TECH_NEWS_PROMPT } from "./prompts.js";
import { getTechNews } from "./news.js";
import { loadSkills, isUrlWhitelisted, LoadedSkill } from "./skills-loader.js";
import {
  getDb,
  closeDb,
  decomposeCharacter,
  queryComponentCandidates,
  getCompositionInstruction,
} from "./calligraphy.js";
import {
  fetchArithmeticTypes,
  fetchArithmeticExercise,
  parseLayout,
  renderArithmeticPdf,
  resolveWorksheetTitle,
  ArithmeticLayout,
} from "./arithmetic.js";

interface CachedPdf {
  buffer: Buffer;
  filename: string;
  createdAt: number;
}

const PDF_CACHE_MAX = 50;
const PDF_CACHE_TTL_MS = 30 * 60 * 1000;
const pdfCache = new Map<string, CachedPdf>();

function cachePdf(buffer: Buffer, filename: string): string {
  const now = Date.now();
  for (const [key, entry] of pdfCache.entries()) {
    if (now - entry.createdAt > PDF_CACHE_TTL_MS) {
      pdfCache.delete(key);
    }
  }
  while (pdfCache.size >= PDF_CACHE_MAX) {
    const oldestKey = pdfCache.keys().next().value;
    if (!oldestKey) break;
    pdfCache.delete(oldestKey);
  }
  const id = randomUUID().slice(0, 12);
  pdfCache.set(id, { buffer, filename, createdAt: now });
  return id;
}

const PORT = parseInt(process.env.PORT || "8000", 10);
const rawHost = process.env.HOST || "0.0.0.0";
const HOST = rawHost === "[::]" ? "::" : rawHost;
const WIKI_DIR = path.resolve(process.cwd(), "wiki");
const SKILLS_DIR = path.resolve(process.cwd(), "skills");

function buildResourceMap(skills: LoadedSkill[]): Map<string, { slug: string; relPath: string; absPath: string; mimeType: string; name: string }> {
  const map = new Map<string, { slug: string; relPath: string; absPath: string; mimeType: string; name: string }>();
  const mimeTypes: Record<string, string> = {
    ".html": "text/html",
    ".htm": "text/html",
    ".md": "text/markdown",
    ".json": "application/json",
    ".js": "application/javascript",
    ".css": "text/css",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
  };

  function scanDir(dir: string, slug: string, prefix: string) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const absPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(absPath, slug, path.join(prefix, entry.name));
      } else if (entry.isFile()) {
        const relPath = path.join(prefix, entry.name);
        const lower = relPath.toLowerCase();
        if (lower.endsWith("skill.md") || lower.endsWith("_meta.json")) continue;
        const ext = path.extname(entry.name).toLowerCase();
        const mimeType = mimeTypes[ext] || "text/plain";
        const uri = `skill://${slug}/${relPath.replace(/\\/g, "/")}`;
        map.set(uri, { slug, relPath, absPath, mimeType, name: `${slug} - ${relPath}` });
      }
    }
  }

  for (const skill of skills) {
    const skillDir = path.join(SKILLS_DIR, `${skill.slug}-1.0.0`);
    if (fs.existsSync(skillDir)) {
      scanDir(skillDir, skill.slug, "");
    }
  }
  return map;
}

function guessMimeType(uri: string): string {
  const ext = path.extname(uri).toLowerCase();
  const mimeTypes: Record<string, string> = {
    ".html": "text/html",
    ".htm": "text/html",
    ".md": "text/markdown",
    ".json": "application/json",
    ".js": "application/javascript",
    ".css": "text/css",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
  };
  return mimeTypes[ext] || "text/plain";
}

function createServer() {
  const server = new Server(
    {
      name: "cyeam-wiki-mcp",
      version: "0.1.0",
    },
    {
      capabilities: {
        tools: {},
        resources: {},
        prompts: {},
      },
    }
  );

  const skills = loadSkills();
  const skillMap = new Map<string, LoadedSkill>(skills.map((s) => [s.slug, s]));
  const resourceMap = buildResourceMap(skills);

  // ---------------------------------------------------------------------------
  // Tools
  // ---------------------------------------------------------------------------

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const allUrls = skills.flatMap((s) => s.whitelist);
    const curlTool = allUrls.length > 0 ? [{
      name: "curl",
      description: `Execute HTTP requests. Allowed URLs: ${allUrls.join(", ")}`,
      inputSchema: {
        type: "object" as const,
        properties: {
          url: {
            type: "string" as const,
            description: "URL to fetch. Must match the allowed URLs.",
          },
          method: {
            type: "string" as const,
            description: "HTTP method (GET, POST, PUT, DELETE, etc.)",
            default: "GET",
          },
          headers: {
            type: "object" as const,
            description: "Request headers as key-value pairs",
          },
          body: {
            type: "string" as const,
            description: "Request body",
          },
        },
        required: ["url"],
      },
    }] : [];

    return {
      tools: [
        {
          name: "wiki_query",
          description:
            "Query the personal knowledge wiki using its native query logic. Reads index, backlinks, and 3-8 relevant articles to synthesize an answer. Must pass parameters as a JSON object with the exact field names listed below.",
          inputSchema: {
            type: "object",
            properties: {
              question: {
                type: "string",
                description:
                  "The question to ask about the wiki subject's life/knowledge. Example: {\"question\": \"How to install openclaw\", \"depth\": 2}",
              },
              depth: {
                type: "integer",
                default: 2,
                description: "How many layers of wikilinks to follow (1-3)",
              },
            },
            required: ["question"],
          },
        },
        {
          name: "wiki_get_article",
          description: "Read a specific wiki article by name or path. Must pass parameters as a JSON object with the exact field name 'name'.",
          inputSchema: {
            type: "object",
            properties: {
              name: {
                type: "string",
                description: "Article title or relative path (without .md). Example: {\"name\": \"OpenClaw\"}",
              },
            },
            required: ["name"],
          },
        },
        {
          name: "wiki_search_index",
          description: "Search the wiki index by keyword. Must pass parameters as a JSON object with the exact field name 'keyword'.",
          inputSchema: {
            type: "object",
            properties: {
              keyword: {
                type: "string",
                description: "Keyword to search in article titles and aliases. Example: {\"keyword\": \"openclaw\"}",
              },
            },
            required: ["keyword"],
          },
        },
        {
          name: "wiki_get_graph",
          description:
            "Return the knowledge graph image of the wiki. Optionally filter by a query to show only related articles and their neighbors. All parameters must be passed as a JSON object with the exact field names listed below.",
          inputSchema: {
            type: "object",
            properties: {
              query: {
                type: "string",
                description:
                  "Optional keyword to filter articles. Only matched articles and their linked neighbors are shown. Example: {\"query\": \"MCP\", \"depth\": 1, \"max_nodes\": 50}",
              },
              depth: {
                type: "integer",
                default: 1,
                description:
                  "How many layers of wikilinks to expand from matched articles (0 = matched only, 1 = one hop, 2 = two hops)",
              },
              max_nodes: {
                type: "integer",
                default: 50,
                description: "Max number of nodes to render in the filtered graph",
              },
            },
          },
        },
        {
          name: "tech_news",
          description: "Get daily technical news from RSS feeds",
          inputSchema: {
            type: "object",
            properties: {
              limit: {
                type: "integer",
                default: 20,
                description: "Max number of news items to return",
              },
            },
          },
        },
        {
          name: "decompose_character",
          description:
            "查询 characters 表，返回指定汉字的 IDS 拆字结构、结构类型与部件列表。支持繁简同库。未收录的字返回明确错误。",
          inputSchema: {
            type: "object" as const,
            properties: {
              char: {
                type: "string" as const,
                description:
                  "要拆分的单个汉字，例如：瑞、端、瑕、珍、思、驚",
              },
            },
            required: ["char"],
          },
        },
        {
          name: "query_component_candidates",
          description:
            "按部件 ID 查询可用于拼字的候选源字列表。JOIN char_parts + library，按 quality_score 降序返回。支持书体过滤与行书变体（如 辶_行书简）。",
          inputSchema: {
            type: "object" as const,
            properties: {
              component_id: {
                type: "string" as const,
                description:
                  "部件 ID，例如：王、耑、心、馬、辶_行书简",
              },
              style: {
                type: "string" as const,
                description:
                  "书体风格过滤，例如：楷书、行书。可选。",
              },
              role: {
                type: "string" as const,
                description:
                  "部件位置过滤，例如：left、right、top、bottom。可选。",
              },
            },
            required: ["component_id"],
          },
        },
        {
          name: "get_composition_instruction",
          description:
            "先拆字，再逐个部件查询元数据（default_ratio、gravity）和候选源字，组装成完整的拼字指令 JSON。用于指导自动拼字或集字排版。",
          inputSchema: {
            type: "object" as const,
            properties: {
              char: {
                type: "string" as const,
                description: "要拼装的汉字",
              },
              style: {
                type: "string" as const,
                description:
                  "书体风格，例如：楷书、行书。",
              },
            },
            required: ["char", "style"],
          },
        },
        {
          name: "arithmetic_types",
          description:
            "查询北师大版小学数学口算题型目录（1~4年级，共34种题型），可按年级筛选。",
          inputSchema: {
            type: "object" as const,
            properties: {
              grade: {
                type: "integer" as const,
                description: "可选，按年级筛选（1、2、3 或 4）；不传则返回全部题型。",
              },
            },
          },
        },
        {
          name: "arithmetic_generate",
          description:
            "生成北师大版小学数学口算练习题，并默认渲染为可打印的 A4 PDF 练习单（支持多列、带竖式空间、多页及参考答案页）。",
          inputSchema: {
            type: "object" as const,
            properties: {
              grade: {
                type: "integer" as const,
                description: "年级（1~4）。不指定 types 时必填；指定 types 时可自动推断。",
              },
              types: {
                type: "array" as const,
                items: { type: "string" as const },
                description:
                  "题型 ID 或中文名称数组，例如 [\"add\", \"subtract\"] 或 [\"表内乘法\"]。不传则按年级混合出题。",
              },
              layout: {
                type: "string" as const,
                enum: ["3", "4", "5", "3-work", "4-work", "5-work"],
                default: "4",
                description:
                  "A4 排版：3/4/5 列（每页20行），或 3-work/4-work/5-work 带竖式空间（每页10行）。默认 4。",
              },
              pages: {
                type: "integer" as const,
                description:
                  "生成页数（1~10）。指定后按排版每页题量自动计算总题数；未指定且未传 count 时默认 1 页。",
              },
              count: {
                type: "integer" as const,
                description: "题目数量（1~1000）。若同时指定 pages，则优先按 pages 计算。",
              },
              answers: {
                type: "boolean" as const,
                default: false,
                description: "是否在返回的 JSON 题目中包含答案。",
              },
              include_answer_sheet: {
                type: "boolean" as const,
                default: false,
                description: "是否在 PDF 末尾附加参考答案页。",
              },
              allow_repeats: {
                type: "boolean" as const,
                default: false,
                description: "题库去重数量不足时是否允许重复出题。",
              },
              seed: {
                type: "integer" as const,
                description: "可选随机种子，用于复现同一套试卷。",
              },
              title: {
                type: "string" as const,
                description: "可选自定义试卷标题。",
              },
              generate_pdf: {
                type: "boolean" as const,
                default: true,
                description: "是否生成 A4 PDF（默认 true）。",
              },
              output_path: {
                type: "string" as const,
                description: "可选，将生成的 PDF 保存到指定本地文件路径。",
              },
            },
          },
        },
        ...curlTool,
      ],
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    if (name === "wiki_query") {
      const question = String((args as any).question || "");
      const depth = Number((args as any).depth ?? 2);
      const result = wikiQuery(question, depth);
      return {
        content: [{ type: "text", text: result }],
      };
    }
    if (name === "wiki_get_article") {
      const articleName = String((args as any).name || "");
      const result = wikiGetArticle(articleName);
      return {
        content: [{ type: "text", text: result }],
      };
    }
    if (name === "wiki_search_index") {
      const keyword = String((args as any).keyword || "");
      const result = wikiSearchIndex(keyword);
      return {
        content: [{ type: "text", text: result }],
      };
    }
    if (name === "wiki_get_graph") {
      const query = String((args as any).query || "");
      const depth = Number((args as any).depth ?? 1);
      const maxNodes = Number((args as any).max_nodes ?? 50);
      const result = await wikiGetGraph({ query, depth, maxNodes });
      if ("error" in result) {
        return {
          content: [{ type: "text", text: result.error }],
        };
      }
      return {
        content: [
          {
            type: "image",
            mimeType: result.mimeType,
            data: result.base64,
          } as any,
        ],
      };
    }
    if (name === "tech_news") {
      const limit = Number((args as any).limit ?? 20);
      const { news, logs } = await getTechNews(limit);
      if (news.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No tech news found in the last 2 days.\n\nDebug logs:\n${logs.join("\n")}`,
            },
          ],
        };
      }
      const content: any[] = news.map((item) => ({
        type: "resource_link",
        uri: item.link,
        name: item.title,
        title: item.title,
        description: item.createTime
          ? `${item.createTime}|||${item.description}`
          : item.description,
      }));
      content.push({
        type: "text",
        text: `Debug logs:\n${logs.join("\n")}`,
      });
      return { content };
    }
    if (name === "decompose_character") {
      const char = String((args as any).char || "").trim();
      if (!char) {
        return {
          content: [{ type: "text", text: "错误: 参数 char 不能为空" }],
          isError: true,
        };
      }
      try {
        const result = decomposeCharacter(char);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `错误: ${err.message}` }],
          isError: true,
        };
      }
    }
    if (name === "query_component_candidates") {
      const componentId = String((args as any).component_id || "").trim();
      const style = (args as any).style
        ? String((args as any).style).trim()
        : undefined;
      const role = (args as any).role
        ? String((args as any).role).trim()
        : undefined;
      if (!componentId) {
        return {
          content: [{ type: "text", text: "错误: 参数 component_id 不能为空" }],
          isError: true,
        };
      }
      try {
        const result = queryComponentCandidates(componentId, role, style);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `错误: ${err.message}` }],
          isError: true,
        };
      }
    }
    if (name === "get_composition_instruction") {
      const char = String((args as any).char || "").trim();
      const style = String((args as any).style || "").trim();
      if (!char) {
        return {
          content: [{ type: "text", text: "错误: 参数 char 不能为空" }],
          isError: true,
        };
      }
      if (!style) {
        return {
          content: [{ type: "text", text: "错误: 参数 style 不能为空" }],
          isError: true,
        };
      }
      try {
        const result = getCompositionInstruction(char, style);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `错误: ${err.message}` }],
          isError: true,
        };
      }
    }
    if (name === "arithmetic_types") {
      const grade = (args as any)?.grade ? Number((args as any).grade) : 0;
      const { data: types, source } = await fetchArithmeticTypes(grade);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ source, count: types.length, types }, null, 2),
          },
        ],
      };
    }
    if (name === "arithmetic_generate") {
      try {
        const a = (args as any) || {};
        const layout = String(a.layout || "4") as ArithmeticLayout;
        const parsedLayout = parseLayout(layout);
        const pages = a.pages !== undefined ? Number(a.pages) : undefined;
        let count = a.count !== undefined ? Number(a.count) : undefined;
        if (pages !== undefined) {
          if (!Number.isInteger(pages) || pages < 1 || pages > 10) {
            throw new Error("pages must be an integer between 1 and 10");
          }
          count = pages * parsedLayout.questionsPerPage;
        } else if (count === undefined) {
          count = parsedLayout.questionsPerPage;
        }

        const includeAnswerSheet = Boolean(a.include_answer_sheet);
        const answers = Boolean(a.answers) || includeAnswerSheet;
        const { data: exercise, source } = await fetchArithmeticExercise({
          grade: a.grade !== undefined ? Number(a.grade) : undefined,
          count,
          types: Array.isArray(a.types) ? a.types.map(String) : undefined,
          seed: a.seed !== undefined ? Number(a.seed) : undefined,
          answers,
          allowRepeats: Boolean(a.allow_repeats),
        });

        const { data: catalog } = await fetchArithmeticTypes(exercise.grade);
        const title = resolveWorksheetTitle(
          exercise,
          a.title ? String(a.title) : undefined,
          catalog
        );
        const generatePdf = a.generate_pdf !== false;
        const content: any[] = [];
        const summary: Record<string, any> = {
          source,
          title,
          grade: exercise.grade,
          seed: exercise.seed,
          layout: parsedLayout.layout,
          questions_per_page: parsedLayout.questionsPerPage,
          pages: Math.ceil(exercise.questions.length / parsedLayout.questionsPerPage),
          count: exercise.questions.length,
        };

        if (generatePdf) {
          const pdfBuffer = await renderArithmeticPdf(exercise, {
            layout: parsedLayout.layout,
            title,
            includeAnswerSheet,
            catalog,
          });
          const pdfId = cachePdf(pdfBuffer, `arithmetic-g${exercise.grade}-${exercise.seed}.pdf`);
          summary.pdf_download_path = `/arithmetic/pdf/${pdfId}`;
          summary.pdf_size_bytes = pdfBuffer.length;

          if (a.output_path) {
            const outPath = path.resolve(String(a.output_path));
            fs.mkdirSync(path.dirname(outPath), { recursive: true });
            fs.writeFileSync(outPath, pdfBuffer);
            summary.saved_path = outPath;
          }

          content.push({
            type: "resource",
            resource: {
              uri: `arithmetic://pdf/${pdfId}.pdf`,
              mimeType: "application/pdf",
              blob: pdfBuffer.toString("base64"),
            },
          });
        }

        summary.questions = exercise.questions.map((q) =>
          Boolean(a.answers) ? q : { type: q.type, text: q.text }
        );

        content.unshift({
          type: "text",
          text: JSON.stringify(summary, null, 2),
        });

        return { content };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `错误: ${err.message}` }],
          isError: true,
        };
      }
    }
    if (name === "curl") {
      const url = String((args as any).url || "");
      const method = String((args as any).method || "GET");
      const headers = (args as any).headers || {};
      const body = (args as any).body;
      if (!url) {
        throw new Error("Missing required argument 'url'");
      }
      const allUrls = skills.flatMap((s) => s.whitelist);
      if (!isUrlWhitelisted(url, allUrls)) {
        return {
          content: [
            {
              type: "text",
              text: `Error: URL not allowed.\nAllowed: ${allUrls.join(", ") || "none"}`,
            },
          ],
          isError: true,
        };
      }
      // 确保 URL 有协议前缀
      const finalUrl = url.match(/^https?:\/\//) ? url : `https://${url}`;
      try {
        const response = await fetch(finalUrl, {
          method,
          headers,
          ...(body ? { body } : {}),
        });
        const text = await response.text();
        return {
          content: [
            {
              type: "text",
              text: `Status: ${response.status}\n\n${text}`,
            },
          ],
        };
      } catch (err: any) {
        return {
          content: [
            {
              type: "text",
              text: `Request failed: ${err.message}`,
            },
          ],
          isError: true,
        };
      }
    }
    throw new Error(`Unknown tool: ${name}`);
  });

  // ---------------------------------------------------------------------------
  // Resources
  // ---------------------------------------------------------------------------

  server.setRequestHandler(ListResourcesRequestSchema, async () => {
    const wikiResources = [
      {
        uri: "wiki://index",
        mimeType: "text/markdown",
        name: "Wiki Index",
        description: "The master index of all wiki articles",
      },
      {
        uri: "wiki://backlinks",
        mimeType: "application/json",
        name: "Wiki Backlinks",
        description: "Reverse link index between wiki articles",
      },
      {
        uri: "wiki://graph",
        mimeType: "image/png",
        name: "Wiki Knowledge Graph",
        description: "Visual graph of wiki article relationships",
      },
    ];
    const skillResources = Array.from(resourceMap.entries()).map(([uri, info]) => ({
      uri,
      mimeType: info.mimeType,
      name: info.name,
      description: `Skill resource: ${info.relPath}`,
    }));
    return {
      resources: [...wikiResources, ...skillResources],
    };
  });

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const { uri } = request.params;
    if (uri === "wiki://index") {
      const p = path.join(WIKI_DIR, "_index.md");
      return {
        contents: [
          {
            uri,
            mimeType: "text/markdown",
            text: fs.existsSync(p) ? fs.readFileSync(p, "utf-8") : "",
          },
        ],
      };
    }
    if (uri === "wiki://backlinks") {
      const p = path.join(WIKI_DIR, "_backlinks.json");
      return {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: fs.existsSync(p) ? fs.readFileSync(p, "utf-8") : "{}",
          },
        ],
      };
    }
    if (uri.startsWith("wiki://article/")) {
      const name = uri.replace("wiki://article/", "");
      const text = wikiGetArticle(name);
      return {
        contents: [
          {
            uri,
            mimeType: "text/markdown",
            text,
          },
        ],
      };
    }
    if (uri === "wiki://graph") {
      const result = await wikiGetGraph();
      if ("error" in result) {
        return {
          contents: [
            {
              uri,
              mimeType: "text/plain",
              text: result.error,
            },
          ],
        };
      }
      const buffer = Buffer.from(result.base64, "base64");
      return {
        contents: [
          {
            uri,
            mimeType: result.mimeType,
            blob: buffer.toString("base64"),
          } as any,
        ],
      };
    }
    if (uri.startsWith("skill://")) {
      const info = resourceMap.get(uri);
      if (!info) {
        throw new Error(`Unknown skill resource: ${uri}`);
      }
      if (!fs.existsSync(info.absPath)) {
        throw new Error(`Skill resource file not found: ${info.absPath}`);
      }
      const content = fs.readFileSync(info.absPath, "utf-8");
      return {
        contents: [
          {
            uri,
            mimeType: info.mimeType,
            text: content,
          },
        ],
      };
    }
    throw new Error(`Unknown resource: ${uri}`);
  });

  // ---------------------------------------------------------------------------
  // Prompts
  // ---------------------------------------------------------------------------

  server.setRequestHandler(ListPromptsRequestSchema, async () => {
    const dynamicPrompts = skills.map((skill) => ({
      name: skill.slug,
      description: `${skill.name} — ${skill.description || "Skill prompt"}`,
    }));

    return {
      prompts: [
        {
          name: "wiki_query_system",
          description: "System prompt for wiki query assistant",
        },
        {
          name: "tech_news_prompt",
          description: "Summarize the latest news through LLM",
          arguments: [
            {
              name: "news",
              description: "News data in json format",
              required: true,
            },
          ],
        },
        ...dynamicPrompts,
      ],
    };
  });

  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    if (name === "wiki_query_system") {
      return {
        description: "Wiki 查询系统提示词",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: WIKI_QUERY_SYSTEM,
            },
          },
        ],
      };
    }
    if (name === "tech_news_prompt") {
      const news = String((args as any)?.news || "");
      if (!news) {
        throw new Error("required argument 'news' is missing or empty");
      }
      return {
        description: "科技新闻总结提示词",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: TECH_NEWS_PROMPT(news),
            },
          },
        ],
      };
    }
    const skill = skillMap.get(name);
    if (skill) {
      let text = skill.markdown;
      if (skill.references && Object.keys(skill.references).length > 0) {
        const parts: string[] = [];
        for (const [refPath, content] of Object.entries(skill.references)) {
          parts.push(`\n\n--- 引用文件: ${refPath} ---\n\n${content}`);
        }
        text += parts.join("");
      }
      return {
        description: `${skill.name} skill prompt`,
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text,
            },
          },
        ],
      };
    }
    throw new Error(`Unknown prompt: ${name}`);
  });

  return server;
}

// ---------------------------------------------------------------------------
// Express + Streamable HTTP
// ---------------------------------------------------------------------------

interface Session {
  server: Server;
  transport: StreamableHTTPServerTransport;
}

const sessions = new Map<string, Session>();

async function main() {
  const app = express();

  app.get("/health", (_req: Request, res: Response) => {
    res.send("ok");
  });

  app.get("/arithmetic/pdf/:id", (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    const entry = pdfCache.get(id);
    if (!entry || Date.now() - entry.createdAt > PDF_CACHE_TTL_MS) {
      pdfCache.delete(id);
      res.status(404).json({ error: "PDF not found or expired" });
      return;
    }
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${entry.filename}"`);
    res.send(entry.buffer);
  });

  app.all("/mcp", async (req: Request, res: Response) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    let session: Session | undefined;

    if (sessionId) {
      session = sessions.get(sessionId);
    }

    if (!session) {
      const sid = randomUUID();
      const server = createServer();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => sid,
      });
      await server.connect(transport);
      session = { server, transport };
      sessions.set(sid, session);
    }

    session.transport.handleRequest(req, res, req.body).catch((err: any) => {
      console.error("Transport request error:", err);
    });
  });

  app.listen(PORT, HOST, () => {
    console.log(`Wiki MCP Server running on http://${HOST}:${PORT}`);
  });
}

main().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
