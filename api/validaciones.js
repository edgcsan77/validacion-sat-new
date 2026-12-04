
import { timingSafeEqual } from "crypto";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  // Acceso interno autorizado
  const secret = process.env.INTERNAL_LOOKUP_TOKEN || "";
  const received = String(req.headers.authorization || "");
  const expected = `Bearer ${secret}`;

  const a = Buffer.from(received);
  const b = Buffer.from(expected);

  if (!secret || a.length !== b.length || !timingSafeEqual(a, b)) {
    return res.status(401).json({
      ok: false,
      error: "No autorizado",
    });
  }

  const norm = (s) =>
    String(s || "").trim().toUpperCase();

  const body = req.body || {};
  const data = body.data || {};

  let D1 = req.query?.D1 || body.D1 || "";
  let D2 = req.query?.D2 || body.D2 || "";
  let D3 = req.query?.D3 || body.D3 || "";

  if (!D3) {
    const idcif = data.IDCIF_ETIQUETA || data.IDCIF || "";
    const rfc = data.RFC || "";

    if (idcif && rfc) {
      D1 = D1 || "10";
      D2 = D2 || "1";
      D3 = `${idcif}_${rfc}`;
    }
  }

  const d1s = String(D1).trim();
  const d2s = String(D2).trim();
  const d3Raw = String(D3).trim();

  if (
    !/^[A-Za-z0-9_Ññ&-]{1,128}$/.test(d3Raw) ||
    d2s !== "1" ||
    !["10", "26"].includes(d1s)
  ) {
    return res.status(400).json({
      ok: false,
      error: "Identificador inválido",
    });
  }

  // CONFIGURACIÓN GITHUB MULTIREPOSITORIO
  const owner = process.env.GITHUB_OWNER;
  const branch = process.env.GITHUB_BRANCH || "main";
  const token = process.env.GITHUB_TOKEN;

  const repos = [...new Set(
    (
      process.env.GITHUB_REPOS ||
      process.env.GITHUB_REPO ||
      ""
    )
      .split(",")
      .map((repo) => repo.trim())
      .filter(Boolean)
  )];

  if (!owner || !token || !repos.length) {
    return res.status(500).json({
      ok: false,
      error: "Configuración GitHub incompleta",
    });
  }

  let upstreamError = false;

  async function readGithub(repo, file) {
    const fileEncoded = file
      .split("/")
      .map(encodeURIComponent)
      .join("/");

    const url =
      `https://api.github.com/repos/${encodeURIComponent(owner)}` +
      `/${encodeURIComponent(repo)}/contents/${fileEncoded}` +
      `?ref=${encodeURIComponent(branch)}`;

    try {
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github.raw+json",
        },
        cache: "no-store",
      });

      if (response.status === 404) {
        return null;
      }

      if (!response.ok) {
        upstreamError = true;
        console.error("GITHUB_ERROR", repo, response.status);
        return null;
      }

      return await response.json();

    } catch (error) {
      upstreamError = true;
      console.error("GITHUB_READ_ERROR", repo);
      return null;
    }
  }

  // 1. BUSCAR ARCHIVOS INDIVIDUALES
  // Primero repo nuevo, después repo anterior.
  for (const repo of repos) {
    const persona = await readGithub(
      repo,
      `public/data/personas/${d3Raw}.json`
    );

    if (persona !== null) {
      return res.status(200).json({
        ok: true,
        key: d3Raw,
        persona,
        source: "github_individual",
        repo,
        verificacionOficial: false,
      });
    }
  }

  // 2. BUSCAR EN personas.json DE AMBOS REPOS
  for (const repo of repos) {
    const db = await readGithub(
      repo,
      "public/data/personas.json"
    );

    if (!db || typeof db !== "object") {
      continue;
    }

    const key = Object.keys(db).find(
      (k) => norm(k) === norm(d3Raw)
    );

    if (key) {
      return res.status(200).json({
        ok: true,
        key,
        persona: db[key],
        source: "github_db",
        repo,
        verificacionOficial: false,
      });
    }
  }

  if (upstreamError) {
    return res.status(502).json({
      ok: false,
      error: "Error consultando GitHub",
    });
  }

  return res.status(404).json({
    ok: false,
    error: "No encontrado",
  });
}
