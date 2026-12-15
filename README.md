# discord-notify-pr-review-request

Github Actions to notify discord when requesting PR review

<img width="471" alt="image" src="https://github.com/captos/discord-notify-pr-review-request/assets/33483699/454adcac-e0c5-45c4-80e3-7ee163125d17">

## Usage

1. Set a secret named 'DISCORD_WEBHOOK' for `Actions`.

> Settings > Secrets and variables > Actions > New repository secret

ex) `https://discord.com/api/webhooks/xxx.../xxx...`

2. Create a file `.github/workflow/notify-pr-review.yml`:

```yml
name: discord-notify-pr-review-request

on:
  pull_request:
    types: [review_requested]
  schedule:
    - cron: "0 0 * * *" # 매일 09:00 KST (UTC 00:00) - 근무시간 외 요청 모아 보내기
  workflow_dispatch:

permissions:
  pull-requests: read
  actions: read

jobs:
  notify:
    runs-on: [ubuntu-latest]
    steps:
      - name: discord-notify-pr-review-request
        uses: seoreu-dev/discord-notify-pr-review-request@v1.2.1
        with:
          token: ${{ secrets.GITHUB_TOKEN }}
          discordWebhookUrl: ${{ secrets.DISCORD_WEBHOOK }}
          # timezone: Asia/Seoul
          # workStartHour: 8
          # workEndHour: 17
```

### Working hours

- 근무시간(`workStartHour` ~ `workEndHour`, 종료 시각 미포함) 안에 온 리뷰 요청은 바로 알림을 보냅니다.
- 근무시간 밖에 온 요청은 보내지 않고, `schedule` 로 실행될 때 리뷰어별로 모아서 한 번에 보냅니다.
  - 범위: 직전에 성공한 스케줄 실행 이후 (처음 실행 시 최근 24시간)
  - 이미 리뷰했거나 요청이 취소된 PR, 닫힌 PR은 빠집니다.
- 주말을 건너뛰려면 cron을 `0 0 * * 1-5` 로 두세요. 월요일 실행 때 주말 동안 온 요청까지 함께 보냅니다.

## Inputs

- `token`(**Required**): GitHub Token
- `discordWebhookUrl`(**Required**): Webhook Url for Discord  
  ex) `https://discord.com/api/webhooks/xxx.../xxx...`
- `timezone`: 근무시간 기준 타임존 (default: `Asia/Seoul`)
- `workStartHour`: 근무 시작 시각, 포함 (default: `8`)
- `workEndHour`: 근무 종료 시각, 미포함 (default: `17`)

## Development

The action runs from the bundled `dist/index.js`. After changing `index.js`, rebuild it and commit `dist/` too:

```sh
npm install
npm run build
```

## License

```
Copyright (c) 2022-present Captos Co., Ltd.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```
