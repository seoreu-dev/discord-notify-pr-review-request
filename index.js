const core = require("@actions/core");
const github = require("@actions/github");
const axios = require("axios");

const ENCODE_PAIR = {
  "<": "&lt;",
  ">": "&gt;",
};

const encodeText = (text) => text.replace(/[<>]/g, (matched) => ENCODE_PAIR[matched]);

const TIMEZONE = core.getInput("timezone") || "Asia/Seoul";
const WORK_START_HOUR = Number(core.getInput("workStartHour") || 8);
const WORK_END_HOUR = Number(core.getInput("workEndHour") || 17);
const DEFAULT_LOOKBACK_MS = 24 * 60 * 60 * 1000;

const REVIEW_GUIDE =
  "💪 코드 리뷰는 코드 품질을 향상시키고, 버그를 줄이며, 팀원 간의 지식 공유와 협업을 촉진하는 핵심 프로세스입니다.\n🙏 적극적인 참여와 의견을 부탁드립니다.";

const hourIn = (date) =>
  Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: TIMEZONE,
      hour: "numeric",
      hourCycle: "h23",
    }).format(date),
  );

// 근무시간: WORK_START_HOUR:00 ~ WORK_END_HOUR:00 (종료 시각 미포함)
const isWorkingHours = (date) => {
  const hour = hourIn(date);
  return hour >= WORK_START_HOUR && hour < WORK_END_HOUR;
};

const postDiscord = (data) =>
  axios({
    method: "post",
    headers: {
      "Content-Type": "application/json",
    },
    url: `${core.getInput("discordWebhookUrl")}`,
    data,
  });

const sendDiscord = ({ repoName, title, url, login }) =>
  postDiscord({
    content: `@${login}, 새로운 리뷰 요청이 도착했어요! 😊`,
    embeds: [
      {
        author: {
          name: `${login}`,
          icon_url: `https://github.com/${login}.png?size=32`,
        },
        title: "새로운 리뷰 요청이 도착했어요! 😊",
        description: `📬 @${login} 님 새로운 리뷰 요청이 도착했어요! 가능한 빠르게 리뷰에 참여해 주세요:`,
        fields: [
          {
            name: `*${repoName}:*`,
            value: `[${encodeText(title)}](${url})`,
          },
          {
            name: "",
            value: REVIEW_GUIDE,
          },
        ],
      },
    ],
  });

const sendDigest = ({ repoName, login, prs }) =>
  postDiscord({
    content: `@${login}, 근무시간 외에 도착한 리뷰 요청 ${prs.length}건이 있어요! ☀️`,
    embeds: [
      {
        author: {
          name: `${login}`,
          icon_url: `https://github.com/${login}.png?size=32`,
        },
        title: `밤사이 도착한 리뷰 요청 ${prs.length}건 ☀️`,
        description: `📬 @${login} 님 좋은 아침이에요! 근무시간 외에 도착한 리뷰 요청을 모아 보내드려요:`,
        fields: [
          {
            name: `*${repoName}:*`,
            // Discord embed field value 는 1024자 제한
            value: prs
              .map(({ title, url }) => `• [${encodeText(title)}](${url})`)
              .join("\n")
              .slice(0, 1024),
          },
          {
            name: "",
            value: REVIEW_GUIDE,
          },
        ],
      },
    ],
  });

// PR 이벤트(review_requested): 근무시간이면 즉시 전송, 아니면 다음 다이제스트로 미룸
const handleReviewRequested = async () => {
  const {
    pull_request: { title, html_url: prUrl },
    sender,
    requested_reviewer: requestedReviewer,
    repository: { full_name: repoName },
  } = github.context.payload;

  if (!requestedReviewer) {
    core.info("Team review requests are not supported. Skipped.");
    return;
  }

  const { login } = requestedReviewer;

  core.notice(`Sender: ${sender.login}, Receiver: ${login}, PR: ${prUrl}`);
  core.info(`'${sender.login}' requests a pr review for ${title}(${prUrl})`);

  if (!isWorkingHours(new Date())) {
    core.notice(
      `Outside working hours (${WORK_START_HOUR}-${WORK_END_HOUR}, ${TIMEZONE}). Deferred to the scheduled digest.`,
    );
    return;
  }

  core.info(`Sending a discord msg to '${login}'...`);
  await sendDiscord({ repoName, title, url: prUrl, login });
  core.notice("Successfully sent");
};

// 마지막으로 성공한 스케줄 실행 시각부터 지금까지를 다이제스트 범위로 사용
const getDigestSince = async (octokit, owner, repo) => {
  const fallback = new Date(Date.now() - DEFAULT_LOOKBACK_MS);
  const workflowRef = process.env.GITHUB_WORKFLOW_REF || "";
  const match = workflowRef.match(/\.github\/workflows\/([^@]+)@/);

  if (!match) return fallback;

  try {
    const { data } = await octokit.rest.actions.listWorkflowRuns({
      owner,
      repo,
      workflow_id: match[1],
      event: "schedule",
      status: "success",
      per_page: 1,
    });
    const lastRun = data.workflow_runs[0];
    return lastRun ? new Date(lastRun.run_started_at || lastRun.created_at) : fallback;
  } catch (error) {
    core.warning(`Failed to fetch previous workflow runs: ${error.message}`);
    return fallback;
  }
};

// 스케줄 실행: 근무시간 외에 요청되었고 아직 대기 중인 리뷰 요청을 리뷰어별로 모아 전송
const handleDigest = async () => {
  const octokit = github.getOctokit(core.getInput("token"));
  const { owner, repo } = github.context.repo;
  const repoName = `${owner}/${repo}`;
  const since = await getDigestSince(octokit, owner, repo);
  const now = new Date();

  core.info(`Collecting off-hours review requests since ${since.toISOString()}...`);

  const pulls = await octokit.paginate(octokit.rest.pulls.list, {
    owner,
    repo,
    state: "open",
    per_page: 100,
  });

  const byReviewer = new Map();

  for (const pr of pulls) {
    const pending = new Set((pr.requested_reviewers || []).map((user) => user.login));
    if (pending.size === 0) continue;

    const events = await octokit.paginate(octokit.rest.issues.listEventsForTimeline, {
      owner,
      repo,
      issue_number: pr.number,
      per_page: 100,
    });

    for (const event of events) {
      if (event.event !== "review_requested" || !event.requested_reviewer) continue;

      const login = event.requested_reviewer.login;
      const requestedAt = new Date(event.created_at);

      if (!pending.has(login)) continue;
      if (requestedAt <= since || requestedAt > now) continue;
      if (isWorkingHours(requestedAt)) continue;

      if (!byReviewer.has(login)) byReviewer.set(login, new Map());
      byReviewer.get(login).set(pr.number, { title: pr.title, url: pr.html_url });
    }
  }

  if (byReviewer.size === 0) {
    core.notice("No off-hours review requests to send.");
    return;
  }

  for (const [login, prMap] of byReviewer) {
    const prs = [...prMap.values()];
    core.info(`Sending a digest of ${prs.length} PR(s) to '${login}'...`);
    await sendDigest({ repoName, login, prs });
  }

  core.notice(`Successfully sent digests to ${byReviewer.size} reviewer(s)`);
};

(async () => {
  try {
    const { eventName } = github.context;

    if (eventName === "schedule" || eventName === "workflow_dispatch") {
      await handleDigest();
    } else {
      await handleReviewRequested();
    }
  } catch (error) {
    core.setFailed(error.message);
  }
})();
