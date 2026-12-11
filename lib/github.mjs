const API = "https://api.github.com/graphql";
const PR_FIELDS = "number title isDraft url createdAt headRefName baseRefName author{__typename login} repository{name}";
// Diff stats are slow on GitHub's side, so they are only requested for PRs that end up on the page.
// Queries using these fields must declare $me: latestOpinionatedReviews drops a reviewer who is requested again, the own review does not.
const DETAIL_FIELDS = "additions deletions changedFiles reviewDecision latestOpinionatedReviews(first:30){nodes{state author{login}}} own:reviews(author:$me,states:[APPROVED,CHANGES_REQUESTED,COMMENTED,DISMISSED],last:1){nodes{state submittedAt}} commits(last:1){nodes{commit{statusCheckRollup{state}}}} files(first:100){nodes{path additions deletions}}";
const MAX_ATTEMPTS = 3;
const MAX_LISTED_FILES = 20;
const MAX_PAGES = 10;
const MAX_STACK_DEPTH = 10;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isBot = (pr) => pr.author?.__typename === "Bot";
const loginOf = (pr) => (pr.author ? pr.author.login + (isBot(pr) ? "[bot]" : "") : "ghost");
const detail = (pr, isGenerated) => {
  const generated = (pr.files?.nodes ?? [])
    .filter((file) => isGenerated(file.path))
    .sort((a, b) => b.additions + b.deletions - (a.additions + a.deletions));
  return {
    add: pr.additions,
    del: pr.deletions,
    files: pr.changedFiles,
    decision: pr.reviewDecision,
    reviews: pr.latestOpinionatedReviews.nodes.map((r) => ({ state: r.state, login: r.author?.login ?? "ghost" })),
    own: pr.own.nodes[0] ? { state: pr.own.nodes[0].state, at: pr.own.nodes[0].submittedAt } : null,
    ci: pr.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null,
    generated: {
      add: generated.reduce((sum, file) => sum + file.additions, 0),
      del: generated.reduce((sum, file) => sum + file.deletions, 0),
      files: generated.length,
      list: generated.slice(0, MAX_LISTED_FILES).map((file) => ({ path: file.path, add: file.additions, del: file.deletions })),
    },
  };
};

export async function fetchQueue({ org, skipRepos, longLived, isGenerated, token }) {
  const graphql = async (query, variables = {}, attempt = 1) => {
    const retry = async () => {
      await sleep(attempt * 1500);
      return graphql(query, variables, attempt + 1);
    };
    let res;
    try {
      res = await fetch(API, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "User-Agent": "kranich" },
        body: JSON.stringify({ query, variables }),
      });
    } catch (e) {
      if (attempt < MAX_ATTEMPTS) return retry();
      throw new Error(`GitHub nicht erreichbar (${e.cause?.code ?? e.message})`);
    }
    const retryable = res.status >= 500 || res.status === 429;
    if (retryable && attempt < MAX_ATTEMPTS) return retry();
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`GitHub ${res.status}: ${body?.message ?? res.statusText}`);
    if (body?.errors?.length) {
      if (attempt < MAX_ATTEMPTS) return retry();
      throw new Error(`GitHub GraphQL: ${body.errors[0].message}`);
    }
    return body.data;
  };

  const slim = (pr) => ({
    number: pr.number,
    title: pr.title,
    draft: pr.isDraft,
    html_url: pr.url,
    user: { login: loginOf(pr) },
    created_at: pr.createdAt,
    repository_url: `https://api.github.com/repos/${org}/${pr.repository.name}`,
  });

  const search = async (qualifier) => {
    const query = `query($q:String!,$after:String){search(query:$q,type:ISSUE,first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{...on PullRequest{${PR_FIELDS}}}}}`;
    const prs = [];
    let after = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const { search: result } = await graphql(query, { q: `org:${org} is:pr is:open -is:draft ${qualifier}`, after });
      prs.push(...result.nodes.filter((pr) => pr?.number && !isBot(pr)));
      if (!result.pageInfo.hasNextPage) break;
      after = result.pageInfo.endCursor;
    }
    return prs;
  };

  const [viewer, mine, review] = await Promise.all([graphql("{viewer{login}}"), search("author:@me"), search("user-review-requested:@me")]);
  const me = viewer.viewer.login;
  const data = { org, viewer: me, skipRepos: [...skipRepos], longLived: [...longLived], fetchedAt: new Date().toISOString(), mine: mine.map(slim), review: review.map(slim), repos: {}, details: {} };

  // Per repo: the listed PRs, later joined by every open PR they are stacked on.
  const kept = new Map();
  for (const pr of [...mine, ...review]) {
    const repo = pr.repository.name;
    if (skipRepos.has(repo)) continue;
    if (!kept.has(repo)) kept.set(repo, new Map());
    kept.get(repo).set(pr.number, pr);
  }
  const listed = [...kept].map(([repo, prs]) => [repo, [...prs.keys()]]);

  const loadDetails = async (repo, numbers) => {
    const fields = numbers.map((n) => `p${n}:pullRequest(number:${n}){${DETAIL_FIELDS}}`).join(" ");
    const { repository } = await graphql(`query($owner:String!,$name:String!,$me:String!){repository(owner:$owner,name:$name){${fields}}}`, { owner: org, name: repo, me });
    for (const [alias, pr] of Object.entries(repository)) data.details[`${repo}#${alias.slice(1)}`] = detail(pr, isGenerated);
  };

  // Walk each stack downwards: find the open PR whose head is a base branch no kept PR covers yet.
  const loadStackBases = async () => {
    const asked = new Set();
    for (let depth = 0; depth < MAX_STACK_DEPTH; depth++) {
      const wanted = [];
      for (const [repo, prs] of kept) {
        const heads = new Set([...prs.values()].map((pr) => pr.headRefName));
        const refs = [...new Set([...prs.values()].map((pr) => pr.baseRefName))].filter((ref) => !longLived.has(ref) && !heads.has(ref) && !asked.has(`${repo}\n${ref}`));
        refs.forEach((ref) => asked.add(`${repo}\n${ref}`));
        if (refs.length) wanted.push([repo, refs]);
      }
      if (!wanted.length) return;
      const query = `query($owner:String!,$me:String!){${wanted
        .map(([repo, refs], i) => `r${i}:repository(owner:$owner,name:${JSON.stringify(repo)}){${refs.map((ref, j) => `b${j}:pullRequests(headRefName:${JSON.stringify(ref)},states:OPEN,first:1,orderBy:{field:CREATED_AT,direction:ASC}){nodes{${PR_FIELDS} ${DETAIL_FIELDS}}}`).join(" ")}}`)
        .join(" ")}}`;
      const result = await graphql(query, { owner: org, me });
      wanted.forEach(([repo], i) => {
        for (const { nodes } of Object.values(result[`r${i}`])) {
          for (const pr of nodes) {
            kept.get(repo).set(pr.number, pr);
            data.details[`${repo}#${pr.number}`] = detail(pr, isGenerated);
          }
        }
      });
    }
  };

  await Promise.all([loadStackBases(), ...listed.map(([repo, numbers]) => loadDetails(repo, numbers))]);

  for (const [repo, prs] of kept) {
    data.repos[repo] = [...prs.values()]
      .sort((a, b) => b.number - a.number)
      .map((pr) => ({ ...slim(pr), head: { ref: pr.headRefName }, base: { ref: pr.baseRefName } }));
  }
  return data;
}
