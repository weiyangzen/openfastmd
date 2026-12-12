import type { Diagnostic } from '@mallard/spec';
import {
  buildBaseIr,
  consumeLeadingNonHeader,
  makeError,
  preprocessInteractionSource,
  serializeSharedStmt,
  serializeWithEnvelope,
  stripTrailingComment,
  tryConsumeSharedLine,
} from './shared.ts';
import type { PreprocessedInteraction } from './shared.ts';
import type {
  GitBranchIR,
  GitCommitIR,
  GitGraphIR,
  InteractionStmt,
  InteractionTimelineParseResult,
} from './types.ts';

const VALID_COMMIT_TYPES = new Set(['NORMAL', 'REVERSE', 'HIGHLIGHT']);

function unquoteToken(raw: string): { value: string; quoted: boolean } {
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return { value: raw.slice(1, -1), quoted: true };
  }
  return { value: raw, quoted: false };
}

function tokenizeGitArgs(rest: string): { ok: boolean; tokens: string[] } {
  const tokens: string[] = [];
  let i = 0;
  while (i < rest.length) {
    while (i < rest.length && /\s/.test(rest[i])) i++;
    if (i >= rest.length) break;
    if (rest[i] === '"') {
      const start = i++;
      while (i < rest.length && rest[i] !== '"') {
        if (rest[i] === '\\' && i + 1 < rest.length) i += 2;
        else i++;
      }
      if (i >= rest.length) return { ok: false, tokens };
      i++;
      tokens.push(rest.slice(start, i));
      continue;
    }
    if (rest[i] === ':') {
      tokens.push(':');
      i++;
      continue;
    }
    const start = i;
    while (i < rest.length && !/[\s:"]/.test(rest[i])) i++;
    tokens.push(rest.slice(start, i));
  }
  return { ok: true, tokens };
}

function parseGitCommitParams(
  tokens: readonly string[],
  allowPositionalMsg: boolean,
): {
  ok: boolean;
  id?: string;
  msg?: string;
  type?: 'NORMAL' | 'REVERSE' | 'HIGHLIGHT';
  tags: string[];
  parent?: string;
  order?: number;
  error?: string;
} {
  let id: string | undefined;
  let msg: string | undefined;
  let type: 'NORMAL' | 'REVERSE' | 'HIGHLIGHT' | undefined;
  const tags: string[] = [];
  let parent: string | undefined;
  let order: number | undefined;
  let i = 0;

  if (allowPositionalMsg && tokens[0] && tokens[0].startsWith('"')) {
    msg = unquoteToken(tokens[0]).value;
    i = 1;
  }

  while (i < tokens.length) {
    const key = tokens[i];
    if (tokens[i + 1] !== ':' || i + 2 >= tokens.length) {
      return { ok: false, tags, error: `Malformed option near '${key}'` };
    }
    const valTok = tokens[i + 2];
    const val = unquoteToken(valTok).value;
    if (key === 'id') id = val;
    else if (key === 'msg') msg = val;
    else if (key === 'tag') tags.push(val);
    else if (key === 'parent') parent = val;
    else if (key === 'order') {
      const n = Number(val);
      if (!Number.isFinite(n)) return { ok: false, tags, error: `Invalid branch order '${val}'` };
      order = n;
    } else if (key === 'type') {
      const upper = val.toUpperCase();
      if (!VALID_COMMIT_TYPES.has(upper)) {
        return { ok: false, tags, error: `Invalid commit type '${val}'` };
      }
      type = upper as 'NORMAL' | 'REVERSE' | 'HIGHLIGHT';
    } else {
      return { ok: false, tags, error: `Unknown gitGraph option '${key}'` };
    }
    i += 3;
  }
  return { ok: true, id, msg, type, tags, parent, order };
}

/** Parse Mermaid `gitGraph` diagram into structured `GitGraphIR`. */
export function parseGitGraph(
  source: string,
  pre?: PreprocessedInteraction,
): InteractionTimelineParseResult<GitGraphIR> {
  const p = pre ?? preprocessInteractionSource(source);
  const { lines, bodyLineOffset, diagnostics, envelope } = p;
  const leading: InteractionStmt[] = [];
  const hdrIdx = consumeLeadingNonHeader(lines, leading);

  const fmCfg = (envelope.frontmatter?.config as Record<string, unknown> | undefined)?.gitGraph as
    | Record<string, unknown>
    | undefined;
  const initCfg = (envelope.init as Record<string, unknown> | undefined)?.gitGraph as
    | Record<string, unknown>
    | undefined;
  const mainBranchName = String(fmCfg?.mainBranchName ?? initCfg?.mainBranchName ?? 'main');

  const ir: GitGraphIR = {
    ...buildBaseIr('gitGraph', 'gitGraph', 'gitGraph', envelope, true),
    direction: 'LR',
    branches: [{ name: mainBranchName, order: 0, headId: null }],
    commits: [],
    currentBranch: mainBranchName,
  };

  if (hdrIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Empty gitGraph diagram', bodyLineOffset));
    ir.statements.push(...leading);
    return { ir, diagnostics };
  }

  const hdr = lines[hdrIdx];
  const hdrStrip = stripTrailingComment(hdr.trimmed);
  const hdrMatch = /^gitGraph(?:\s+(LR|TB|BT))?\s*:?$/.exec(hdrStrip.code.trim());
  if (!hdrMatch) {
    diagnostics.push(
      makeError(hdr.line, hdr.col, `Invalid gitGraph header '${hdr.trimmed}'`, bodyLineOffset),
    );
  } else if (hdrMatch[1]) {
    ir.direction = hdrMatch[1];
  }
  ir.headerLine = hdr.raw;
  ir.statements.push(...leading);

  const branchMap = new Map<string, GitBranchIR>();
  branchMap.set(mainBranchName, ir.branches[0]);
  const commitMap = new Map<string, GitCommitIR>();
  let seq = 0;
  let headCommit: GitCommitIR | null = null;
  let i = hdrIdx + 1;

  const failLine = (curLine: number, curCol: number, msg: string): void => {
    diagnostics.push(makeError(curLine, curCol, msg, bodyLineOffset));
  };

  while (i < lines.length) {
    const nextShared = tryConsumeSharedLine(
      lines,
      i,
      bodyLineOffset,
      ir,
      diagnostics,
      ir.statements,
      { allowTitle: true, allowTitleColon: true },
    );
    if (nextShared !== -1) {
      i = nextShared;
      continue;
    }

    const cur = lines[i];
    const stripped = stripTrailingComment(cur.raw);
    const code = stripped.code.trim();
    const inlineComment = stripped.comment;

    if (/^options\b/i.test(code)) {
      const optLines = [cur.raw];
      if (!/\bend\s*$/.test(code)) {
        i++;
        while (i < lines.length) {
          optLines.push(lines[i].raw);
          if (/^\s*end\s*$/i.test(lines[i].raw)) {
            i++;
            break;
          }
          i++;
        }
      } else {
        i++;
      }
      ir.statements.push({ kind: 'gitOptions', data: { rawLines: optLines } });
      continue;
    }

    const cmdMatch = /^(commit|branch|checkout|switch|merge|cherry-pick)(?:\s+(.*))?$/.exec(code);
    if (!cmdMatch) {
      failLine(cur.line, cur.col, `Invalid gitGraph statement '${code}'`);
      i++;
      continue;
    }

    const cmd = cmdMatch[1];
    const rest = (cmdMatch[2] ?? '').trim();
    const tokRes = tokenizeGitArgs(rest);
    if (!tokRes.ok) {
      failLine(cur.line, cur.col, `Unclosed string in gitGraph '${cmd}' statement`);
      i++;
      continue;
    }
    const toks = tokRes.tokens;

    if (cmd === 'commit') {
      const parsed = parseGitCommitParams(toks, true);
      if (!parsed.ok || parsed.parent !== undefined || parsed.order !== undefined) {
        failLine(cur.line, cur.col, parsed.error ?? 'Invalid commit attributes');
        i++;
        continue;
      }
      const id = parsed.id || `${seq}-auto`;
      const commitObj: GitCommitIR = {
        id,
        customId: Boolean(parsed.id),
        branch: ir.currentBranch,
        seq: seq++,
        parents: headCommit ? [headCommit.id] : [],
        type: parsed.type ?? 'NORMAL',
        message: parsed.msg ?? '',
        tags: parsed.tags,
      };
      headCommit = commitObj;
      ir.commits.push(commitObj);
      commitMap.set(id, commitObj);
      branchMap.get(ir.currentBranch)!.headId = id;
      ir.nodes.push({ id, label: commitObj.message || id, attrs: { branch: ir.currentBranch, type: commitObj.type } });
      for (const pid of commitObj.parents) ir.edges.push({ from: pid, to: id });
      ir.statements.push({
        kind: 'gitCommit',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { raw: stripped.code, commit: commitObj },
      });
      i++;
      continue;
    }

    if (cmd === 'branch') {
      if (toks.length === 0) {
        failLine(cur.line, cur.col, 'Missing branch name');
        i++;
        continue;
      }
      const { value: name, quoted } = unquoteToken(toks[0]);
      const optParsed = parseGitCommitParams(toks.slice(1), false);
      if (!optParsed.ok || optParsed.id || optParsed.msg || optParsed.type || optParsed.tags.length > 0 || optParsed.parent) {
        failLine(cur.line, cur.col, optParsed.error ?? 'Invalid branch options');
        i++;
        continue;
      }
      if (branchMap.has(name)) {
        failLine(cur.line, cur.col, `Branch '${name}' already exists`);
        i++;
        continue;
      }
      const br: GitBranchIR = {
        name,
        ...(quoted ? { quoted: true } : {}),
        ...(optParsed.order !== undefined ? { order: optParsed.order } : {}),
        headId: headCommit ? headCommit.id : null,
      };
      ir.branches.push(br);
      branchMap.set(name, br);
      ir.currentBranch = name;
      ir.statements.push({
        kind: 'gitBranch',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { raw: stripped.code, branch: br },
      });
      i++;
      continue;
    }

    if (cmd === 'checkout' || cmd === 'switch') {
      if (toks.length !== 1) {
        failLine(cur.line, cur.col, `Invalid '${cmd}' target`);
        i++;
        continue;
      }
      const { value: name } = unquoteToken(toks[0]);
      const targetBr = branchMap.get(name);
      if (!targetBr) {
        failLine(cur.line, cur.col, `Cannot ${cmd} nonexistent branch '${name}'`);
        i++;
        continue;
      }
      ir.currentBranch = name;
      headCommit = targetBr.headId ? (commitMap.get(targetBr.headId) ?? null) : null;
      ir.statements.push({
        kind: 'gitCheckout',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { raw: stripped.code, branch: name, keyword: cmd },
      });
      i++;
      continue;
    }

    if (cmd === 'merge') {
      if (toks.length === 0) {
        failLine(cur.line, cur.col, 'Missing merge branch name');
        i++;
        continue;
      }
      const { value: otherBranch } = unquoteToken(toks[0]);
      const optParsed = parseGitCommitParams(toks.slice(1), false);
      if (!optParsed.ok || optParsed.msg || optParsed.parent || optParsed.order !== undefined) {
        failLine(cur.line, cur.col, optParsed.error ?? 'Invalid merge options');
        i++;
        continue;
      }
      const curBrObj = branchMap.get(ir.currentBranch);
      const otherBrObj = branchMap.get(otherBranch);
      const curCommit = curBrObj?.headId ? commitMap.get(curBrObj.headId) : undefined;
      const otherCommit = otherBrObj?.headId ? commitMap.get(otherBrObj.headId) : undefined;

      if (otherBranch === ir.currentBranch || (curCommit && otherCommit && curCommit.branch === otherBranch)) {
        failLine(cur.line, cur.col, `Cannot merge branch '${otherBranch}' into itself`);
      } else if (!curCommit) {
        failLine(cur.line, cur.col, `Current branch '${ir.currentBranch}' has no commits to merge into`);
      } else if (!otherBrObj) {
        failLine(cur.line, cur.col, `Branch '${otherBranch}' to merge does not exist`);
      } else if (!otherCommit) {
        failLine(cur.line, cur.col, `Branch '${otherBranch}' has no commits`);
      } else if (curCommit === otherCommit) {
        failLine(cur.line, cur.col, 'Both branches have the same head commit');
      } else if (optParsed.id && commitMap.has(optParsed.id)) {
        failLine(cur.line, cur.col, `Merge commit id '${optParsed.id}' already exists`);
      } else {
        const id = optParsed.id || `${seq}-auto`;
        const mergeCommit: GitCommitIR = {
          id,
          customId: Boolean(optParsed.id),
          branch: ir.currentBranch,
          seq: seq++,
          parents: [curCommit.id, otherCommit.id],
          type: 'MERGE',
          ...(optParsed.type ? { customType: optParsed.type } : {}),
          message: `merged branch ${otherBranch} into ${ir.currentBranch}`,
          tags: optParsed.tags,
        };
        headCommit = mergeCommit;
        ir.commits.push(mergeCommit);
        commitMap.set(id, mergeCommit);
        curBrObj!.headId = id;
        ir.nodes.push({ id, label: mergeCommit.message, attrs: { branch: ir.currentBranch, type: 'MERGE' } });
        for (const pid of mergeCommit.parents) ir.edges.push({ from: pid, to: id });
        ir.statements.push({
          kind: 'gitMerge',
          indent: cur.indent,
          ...(inlineComment ? { inlineComment } : {}),
          data: { raw: stripped.code, merge: mergeCommit, otherBranch },
        });
      }
      i++;
      continue;
    }

    // cmd === 'cherry-pick'
    const cp = parseGitCommitParams(toks, false);
    if (!cp.ok || !cp.id || cp.msg || cp.type || cp.order !== undefined) {
      failLine(cur.line, cur.col, cp.error ?? 'Invalid cherry-pick arguments (id required)');
      i++;
      continue;
    }
    const sourceCommit = commitMap.get(cp.id);
    const curBrObj = branchMap.get(ir.currentBranch);
    const curCommit = curBrObj?.headId ? commitMap.get(curBrObj.headId) : undefined;
    if (!sourceCommit) {
      failLine(cur.line, cur.col, `Unknown cherry-pick source commit '${cp.id}'`);
    } else if (cp.parent && !sourceCommit.parents.includes(cp.parent)) {
      failLine(cur.line, cur.col, `Specified parent '${cp.parent}' is not an immediate parent of '${cp.id}'`);
    } else if (sourceCommit.type === 'MERGE' && !cp.parent) {
      failLine(cur.line, cur.col, `Cherry-picking merge commit '${cp.id}' requires an immediate parent`);
    } else if (sourceCommit.branch === ir.currentBranch) {
      failLine(cur.line, cur.col, `Source commit '${cp.id}' is already on current branch`);
    } else if (!curCommit) {
      failLine(cur.line, cur.col, `Current branch '${ir.currentBranch}' has no commits`);
    } else {
      const id = `${seq}-auto`;
      const picked: GitCommitIR = {
        id,
        customId: false,
        branch: ir.currentBranch,
        seq: seq++,
        parents: [curCommit.id, sourceCommit.id],
        type: 'CHERRY_PICK',
        message: `cherry-picked ${sourceCommit.message} into ${ir.currentBranch}`,
        tags: cp.tags,
      };
      headCommit = picked;
      ir.commits.push(picked);
      commitMap.set(id, picked);
      curBrObj!.headId = id;
      ir.nodes.push({ id, label: picked.message, attrs: { branch: ir.currentBranch, type: 'CHERRY_PICK' } });
      for (const pid of picked.parents) ir.edges.push({ from: pid, to: id });
      ir.statements.push({
        kind: 'gitCherryPick',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { raw: stripped.code, commit: picked },
      });
    }
    i++;
  }

  return { ir, diagnostics };
}

/** Serialize `GitGraphIR` back to lossless, byte-idempotent Mermaid `gitGraph` source. */
export function serializeGitGraph(ir: GitGraphIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  for (const stmt of ir.statements) {
    if (!headerEmitted && stmt.kind !== 'comment' && stmt.kind !== 'directive' && stmt.kind !== 'blank') {
      out.push(ir.headerLine || ir.keyword || 'gitGraph');
      headerEmitted = true;
    }
    const shared = serializeSharedStmt(stmt);
    if (shared) {
      out.push(...shared);
      continue;
    }
    if (stmt.kind === 'gitOptions') {
      out.push(...((stmt.data.rawLines as string[]) ?? []));
      continue;
    }
    const tail = stmt.inlineComment ? ` ${stmt.inlineComment}` : '';
    out.push(`${String(stmt.data.raw ?? '')}${tail}`);
  }
  if (!headerEmitted) out.push(ir.headerLine || ir.keyword || 'gitGraph');
  return serializeWithEnvelope(ir, out);
}
