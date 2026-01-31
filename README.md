# bootlog

<img src="https://cdn.xserv.pp.ua/files/images/xxanqw/bootlog.png" height="512">

Ultra simple boot log parser to generate a report with highlighted errors and warnings. (Linux only obviously)

## Installation
Ensure that you have [Bun](https://bun.sh/) and journalctl installed.

Clone this repository and navigate to the project directory:

```bash
git clone https://github.com/xxanqw/bootlog.git
cd bootlog
```

Install dependencies:

```bash
bun install
```

Run:

```bash
bun run index.ts
```