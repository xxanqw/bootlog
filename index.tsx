import React, { useState, useEffect } from 'react';
import { render, Box, Text, useApp } from 'ink';
import SelectInput from 'ink-select-input';
import Spinner from 'ink-spinner';
import open from 'open';
import fs from 'node:fs/promises';
import path from 'node:path';

interface BootSession {
  index: string;
  id: string;
  description: string;
}

interface LogEntry {
  __CURSOR: string;
  __REALTIME_TIMESTAMP: string;
  __MONOTONIC_TIMESTAMP: string;
  _BOOT_ID: string;
  PRIORITY?: string;
  MESSAGE?: string;
  SYSLOG_IDENTIFIER?: string;
  _TRANSPORT?: string;
  [key: string]: any;
}


async function getBootSessions(): Promise<BootSession[]> {
  let proc: any = Bun.spawn(["journalctl", "--list-boots"], {
    stderr: "ignore",
  });
  
  let text = await new Response(proc.stdout).text();
  let exitCode = await proc.exited;

  if (exitCode !== 0 || !text.trim()) {
      // Clear previous output/handling
      console.log("\x1b[33m%s\x1b[0m", "\n[System] logic requires privileges. Attempting sudo (watch for password prompt)...");
      
      proc = Bun.spawn(["sudo", "journalctl", "--list-boots"], {
        stdin: "inherit",
        stderr: "inherit",
        stdout: "pipe"
      });
      
      text = await new Response(proc.stdout).text();
      exitCode = await proc.exited;
      
      if (exitCode !== 0) {
          throw new Error("Could not list boots. Permission denied or cancelled.");
      }
  }

  const lines = text.trim().split('\n');
  if (lines.length === 0 || (lines.length === 1 && !lines[0])) {
      return [];
  }

  return lines.map(line => {
    const parts = line.trim().split(/\s+/);
    const index = parts[0];
    const id = parts[1];
    const description = parts.slice(2).join(' ');
    return { index, id, description: `${index} (${description})` };
  }).reverse();
}

async function getBootLogs(bootId: string): Promise<LogEntry[]> {
  let proc: any = Bun.spawn(["journalctl", "-b", bootId, "-o", "json"], {
      stderr: "ignore"
  });
  
  let text = await new Response(proc.stdout).text();
  let exitCode = await proc.exited;

  if (exitCode !== 0 || text.trim().length < 50) { 
      console.log("\x1b[33m%s\x1b[0m", "\n[System] logic requires privileges. Attempting sudo (watch for password prompt)...");
      
      proc = Bun.spawn(["sudo", "journalctl", "-b", bootId, "-o", "json"], {
          stdin: "inherit",
          stderr: "inherit",
          stdout: "pipe"
      });
      text = await new Response(proc.stdout).text();
  }
  
  const lines = text.trim().split('\n');
  const logs: LogEntry[] = [];
  
  for (const line of lines) {
      if (!line) continue;
      try {
          logs.push(JSON.parse(line));
      } catch (e) {
      }
  }
  return logs;
}

function generateHtml(logs: LogEntry[]): string {
  const errorLogsCount = logs.filter(l => l.PRIORITY && parseInt(l.PRIORITY) <= 3).length;
  const totalLogs = logs.length;
  const logsJson = JSON.stringify(logs).replace(/<\/script/g, '<\\/script');

  return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Boot Log Report</title>
      <style>
        :root { --bg: #1e1e1e; --text: #d4d4d4; --header: #252526; --border: #333; --accent: #007acc; }
        body { font-family: system-ui, -apple-system, monospace; background: var(--bg); color: var(--text); margin: 0; display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
        
        header { background: var(--header); padding: 10px 20px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; height: 50px; flex-shrink: 0; }
        h1 { margin: 0; font-size: 18px; color: #fff; }
        .stats { font-size: 14px; }
        .stats strong { margin-left: 10px; }
        .error-stat { color: #ff8a80; }
        
        .controls { padding: 10px 20px; border-bottom: 1px solid var(--border); background: var(--bg); display: flex; gap: 10px; height: 40px; align-items: center; flex-shrink: 0; }
        input[type="text"] { background: #333; border: 1px solid #444; color: #fff; padding: 5px 10px; border-radius: 4px; width: 300px; }
        .checkbox-label { display: flex; align-items: center; font-size: 14px; cursor: pointer; user-select: none; }
        .checkbox-label input { margin-right: 5px; }

        #main-layout { display: flex; flex: 1; overflow: hidden; position: relative; }
        #table-container { flex: 1; overflow-y: auto; position: relative; }
        
        #minimap-container { width: 100px; background: #1e1e1e; border-left: 1px solid var(--border); position: relative; overflow: hidden; flex-shrink: 0; cursor: pointer; }
        canvas { display: block; width: 100%; height: 100%; }
        #minimap-slider { position: absolute; left: 0; width: 100%; background: rgba(255, 255, 255, 0.1); border-top: 1px solid rgba(255,255,255,0.2); border-bottom: 1px solid rgba(255,255,255,0.2); pointer-events: none; transition: top 0.05s ease-out; box-sizing: border-box; }
        #minimap-slider:hover { background: rgba(255, 255, 255, 0.2); }

        table { width: 100%; border-collapse: collapse; font-size: 13px; table-layout: fixed; }
        thead { position: sticky; top: 0; background: var(--header); z-index: 10; }
        th { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); color: #fff; }
        td { padding: 4px 10px; border-bottom: 1px solid #333; vertical-align: top; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        
        th:nth-child(1), td:nth-child(1) { width: 160px; }
        th:nth-child(2), td:nth-child(2) { width: 60px; }
        th:nth-child(3), td:nth-child(3) { width: 200px; }
        th:nth-child(4), td:nth-child(4) { width: auto; }

        .row-error { background: rgba(244, 67, 54, 0.15); }
        .row-error td { color: #ff8a80; }
        .badge { padding: 1px 5px; border-radius: 3px; font-weight: bold; font-size: 11px; display: inline-block; text-align: center; width: 15px; }
        .p-0, .p-1, .p-2, .p-3 { background: #d32f2f; color: white; }
        .p-4 { background: #fbc02d; color: black; }
        .p-5, .p-6, .p-7 { background: #388e3c; color: white; }
        .source { color: #64b5f6; font-weight: 500; }
        .message { font-family: 'Consolas', 'Monaco', monospace; white-space: pre-wrap; word-break: break-all; }

        #virtual-spacer { height: 0; }
        
        ::-webkit-scrollbar { width: 10px; height: 10px; }
        ::-webkit-scrollbar-track { background: var(--bg); }
        ::-webkit-scrollbar-thumb { background: #444; border-radius: 5px; }
        ::-webkit-scrollbar-thumb:hover { background: #555; }
      </style>
    </head>
    <body>
      <header>
        <h1>Boot Log Report</h1>
        <div class="stats">
          Total: <span id="count-total">${totalLogs}</span>
          <strong class="error-stat">Errors: <span id="count-error">${errorLogsCount}</span></strong>
          <strong id="showing-stats" style="color: #888; margin-left: 20px;"></strong>
        </div>
      </header>

      <div class="controls">
        <input type="text" id="search-input" placeholder="Search messages or sources...">
        <label class="checkbox-label">
          <input type="checkbox" id="errors-only"> Errors Only
        </label>
      </div>

      <div id="main-layout">
        <div id="table-container">
          <div id="virtual-spacer"></div>
          <table id="log-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Pri</th>
                <th>Source</th>
                <th>Message</th>
              </tr>
            </thead>
            <tbody id="table-body">
            </tbody>
          </table>
        </div>
        
        <div id="minimap-container">
            <canvas id="minimap"></canvas>
            <div id="minimap-slider"></div>
        </div>
      </div>

      <script>
        const ALL_LOGS = ${logsJson};
        let visibleLogs = ALL_LOGS;
        
        const container = document.getElementById('table-container');
        const spacer = document.getElementById('virtual-spacer');
        const tbody = document.getElementById('table-body');
        const searchInput = document.getElementById('search-input');
        const errorsOnlyCheckbox = document.getElementById('errors-only');
        const showingStats = document.getElementById('showing-stats');
        
        const minimapContainer = document.getElementById('minimap-container');
        const canvas = document.getElementById('minimap');
        const ctx = canvas.getContext('2d', { alpha: false });
        const slider = document.getElementById('minimap-slider');

        const ROW_HEIGHT = 28; 
        const BUFFER = 20;     

        function formatTime(ts) {
          if (!ts) return '-';
          return new Date(parseInt(ts) / 1000).toLocaleString();
        }

        function filterLogs() {
          const query = searchInput.value.toLowerCase();
          const errorsOnly = errorsOnlyCheckbox.checked;

          visibleLogs = ALL_LOGS.filter(log => {
            const pri = parseInt(log.PRIORITY || '6');
            if (errorsOnly && pri > 3) return false;
            
            if (query) {
              const msg = (log.MESSAGE || '').toLowerCase();
              const src = (log.SYSLOG_IDENTIFIER || '').toLowerCase();
              return msg.includes(query) || src.includes(query);
            }
            return true;
          });

          container.scrollTop = 0;
          updateVirtualScroll();
          drawMinimap(); // Redraw minimap on filter
          updateMinimapSlider();
          
          showingStats.textContent = visibleLogs.length !== ALL_LOGS.length 
            ? \`Showing: \${visibleLogs.length}\` 
            : '';
        }

        function renderRow(log) {
          const priority = parseInt(log.PRIORITY || '6');
          const isError = priority <= 3;
          const source = log.SYSLOG_IDENTIFIER || 'kernel';
          const message = log.MESSAGE || '';
          const time = formatTime(log.__REALTIME_TIMESTAMP);

          return \`
            <tr class="\${isError ? 'row-error' : ''}" style="height: \${ROW_HEIGHT}px">
              <td>\${time}</td>
              <td><span class="badge p-\${priority}">\${priority}</span></td>
              <td class="source" title="\${source}">\${source}</td>
              <td class="message">\${message.replace(/</g, '&lt;')}</td>
            </tr>
          \`;
        }

        function updateVirtualScroll() {
          const totalHeight = visibleLogs.length * ROW_HEIGHT;

          const scrollTop = container.scrollTop;
          const viewportHeight = container.clientHeight;

          let startIdx = Math.floor(scrollTop / ROW_HEIGHT) - BUFFER;
          let endIdx = Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + BUFFER;

          if (startIdx < 0) startIdx = 0;
          if (endIdx > visibleLogs.length) endIdx = visibleLogs.length;

          const offsetY = startIdx * ROW_HEIGHT;
          const rowsHtml = visibleLogs.slice(startIdx, endIdx).map(renderRow).join('');
          
          const bottomHeight = (visibleLogs.length - endIdx) * ROW_HEIGHT;
          
          document.getElementById('virtual-spacer').style.display = 'none'; 
          
          tbody.innerHTML = \`
            <tr style="height: \${offsetY}px"><td colspan="4" style="border:0; padding:0"></td></tr>
            \${rowsHtml}
            <tr style="height: \${bottomHeight}px"><td colspan="4" style="border:0; padding:0"></td></tr>
          \`;
          
          updateMinimapSlider();
        }

        function drawMinimap() {
            const rect = minimapContainer.getBoundingClientRect();
            canvas.width = rect.width;
            canvas.height = rect.height;

            const w = canvas.width;
            const h = canvas.height;
            const count = visibleLogs.length;
            
            ctx.fillStyle = '#1e1e1e';
            ctx.fillRect(0, 0, w, h);

            if (count === 0) return;
            
            const colorError = '#ff5252';
            const colorWarn = '#fbc02d';
            const colorInfo = '#606060';
            
            const imgData = ctx.createImageData(w, h);
            const data = imgData.data;

            const pixelMap = new Uint8Array(h);
            
            for (let i = 0; i < count; i++) {
                const y = Math.floor((i / count) * h);
                if (y >= h) continue;
                
                const log = visibleLogs[i];
                const pri = parseInt(log.PRIORITY || '6');

                if (pri <= 3) {
                    pixelMap[y] = 2; // Error
                } else if (pixelMap[y] === 0) {
                    pixelMap[y] = 1; // Info
                }
            }

            for (let y = 0; y < h; y++) {
                const status = pixelMap[y];
                if (status === 0) continue;
                
                let r, g, b;
                if (status === 2) { r=255; g=82; b=82; } // Error
                else { r=80; g=80; b=80; } // Info

                const rowStart = y * w * 4;

                for (let x = 0; x < w; x++) {
                    const idx = rowStart + (x * 4);
                    data[idx] = r;
                    data[idx+1] = g;
                    data[idx+2] = b;
                    data[idx+3] = 255; // Alpha
                }
            }
            
            ctx.putImageData(imgData, 0, 0);
        }

        function updateMinimapSlider() {
            const totalScrollHeight = container.scrollHeight;
            const viewportHeight = container.clientHeight;
            const scrollTop = container.scrollTop;
            const minimapHeight = minimapContainer.clientHeight;
            
            if (totalScrollHeight <= viewportHeight) {
                slider.style.display = 'none';
                return;
            }
            slider.style.display = 'block';

            const visibleCount = Math.floor(viewportHeight / ROW_HEIGHT);
            const totalCount = visibleLogs.length;
            
            let sliderH = (visibleCount / totalCount) * minimapHeight;
            if (sliderH < 20) sliderH = 20; // Min height

            const topIndex = scrollTop / ROW_HEIGHT;
            let sliderTop = (topIndex / totalCount) * minimapHeight;

            if (sliderTop < 0) sliderTop = 0;
            if (sliderTop + sliderH > minimapHeight) sliderTop = minimapHeight - sliderH;
            
            slider.style.height = sliderH + 'px';
            slider.style.top = sliderTop + 'px';
        }

        function scrollToMinimap(y) {
            const h = minimapContainer.clientHeight;
            const ratio = y / h;
            
            const totalLogs = visibleLogs.length;
            const targetRow = Math.floor(ratio * totalLogs);
            
            const viewportRows = container.clientHeight / ROW_HEIGHT;
            const centeredRow = targetRow - (viewportRows / 2);
            
            const targetScroll = centeredRow * ROW_HEIGHT;
            
            container.scrollTop = targetScroll;
        }
        
        let isDragging = false;

        minimapContainer.addEventListener('mousedown', (e) => {
            isDragging = true;
            scrollToMinimap(e.offsetY);
        });
        
        window.addEventListener('mousemove', (e) => {
            if (!isDragging) return;
            const rect = minimapContainer.getBoundingClientRect();
            const y = e.clientY - rect.top;
            scrollToMinimap(y);
        });
        
        window.addEventListener('mouseup', () => {
            isDragging = false;
        });

        container.addEventListener('scroll', () => {
          requestAnimationFrame(updateVirtualScroll);
        });

        searchInput.addEventListener('input', filterLogs);
        errorsOnlyCheckbox.addEventListener('change', filterLogs);

        window.addEventListener('resize', () => {
            drawMinimap();
            updateVirtualScroll();
        });

        setTimeout(() => {
            drawMinimap();
            updateVirtualScroll();
        }, 0);

      </script>
    </body>
    </html>
  `;
}

const App = () => {
  const [step, setStep] = useState<'loading_boots' | 'selecting' | 'fetching' | 'done' | 'error'>('loading_boots');
  const [boots, setBoots] = useState<BootSession[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [reportPath, setReportPath] = useState('');
  const { exit } = useApp();

  useEffect(() => {
    getBootSessions()
      .then(sessions => {
        if (sessions.length === 0) {
            setErrorMsg("No boot sessions found or permission denied.");
            setStep('error');
        } else {
            setBoots(sessions);
            setStep('selecting');
        }
      })
      .catch(err => {
        setErrorMsg(err.message);
        setStep('error');
      });
  }, []);

  const handleSelect = async (item: { value: string }) => {
    setStep('fetching');
    try {
      const logs = await getBootLogs(item.value);
      const html = generateHtml(logs);
      const filename = `boot-report-${item.value}.html`;
      const filePath = path.resolve(process.cwd(), filename);
      
      await fs.writeFile(filePath, html);
      setReportPath(filePath);
      
      try {
          await open(filePath);
      } catch (e) {
      }
      
      setStep('done');
      setTimeout(() => exit(), 100); 
    } catch (err: any) {
      setErrorMsg(err.message);
      setStep('error');
    }
  };

  if (step === 'loading_boots') {
    return (
      <Box>
        <Text color="green"><Spinner type="dots" /> Loading boot sessions...</Text>
      </Box>
    );
  }

  if (step === 'error') {
    return (
      <Box flexDirection="column">
        <Text color="red" bold>Error:</Text>
        <Text>{errorMsg}</Text>
        <Text color="gray">Note: You might need to run this with 'sudo'.</Text>
      </Box>
    );
  }

  if (step === 'selecting') {
    const items = boots.map(b => ({
      label: b.description,
      value: b.id
    }));

    return (
      <Box flexDirection="column">
        <Text bold color="cyan">Select a boot session to analyze:</Text>
        <SelectInput items={items} onSelect={handleSelect} />
      </Box>
    );
  }

  if (step === 'fetching') {
    return (
      <Box>
        <Text color="yellow"><Spinner type="line" /> Fetching and parsing logs... This might take a moment.</Text>
      </Box>
    );
  }

  if (step === 'done') {
    return (
      <Box flexDirection="column" borderStyle="round" borderColor="green" padding={1}>
        <Text bold color="green">✔ Report Generated Successfully!</Text>
        <Text>Saved to: <Text underline>{reportPath}</Text></Text>
        <Text color="gray">Opening browser...</Text>
      </Box>
    );
  }

  return null;
};

render(<App />);