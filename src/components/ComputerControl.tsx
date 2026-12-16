import React, { useState, useRef, useEffect } from 'react';
import {
  Monitor,
  MousePointer,
  Keyboard,
  Camera,
  Play,
  Square,
  AlertTriangle,
  Shield,
  Eye,
  Crosshair,
  Sparkles,
  RefreshCw,
  Terminal,
  CheckCircle2,
  Sliders,
  ExternalLink,
} from 'lucide-react';
import { CompanionStatus } from '../types';
import { PermissionSettings } from '../security/permissions';

interface ComputerControlProps {
  companionStatus: CompanionStatus;
  permissions: PermissionSettings;
  onEmergencyStop: () => void;
  onSendAgentCommand: (command: string) => void;
  onRequestCompanionMouse: (action: string, x?: number, y?: number) => Promise<any>;
  onRequestCompanionKeyboard: (action: string, text?: string, key?: string) => Promise<any>;
}

export const ComputerControl: React.FC<ComputerControlProps> = ({
  companionStatus,
  permissions,
  onEmergencyStop,
  onSendAgentCommand,
  onRequestCompanionMouse,
  onRequestCompanionKeyboard,
}) => {
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [lastSnapshotUrl, setLastSnapshotUrl] = useState<string | null>(null);
  const [mouseCoords, setMouseCoords] = useState<{ x: number; y: number }>({ x: 960, y: 540 });
  const [simulatedClick, setSimulatedClick] = useState<{ x: number; y: number } | null>(null);
  const [keyboardText, setKeyboardText] = useState('');
  const [selectedHotkey, setSelectedHotkey] = useState('Enter');
  const [analysisText, setAnalysisText] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  // Connect to screen using Web Display Capture API
  const handleConnectToComputer = async () => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          displaySurface: 'monitor',
        },
        audio: false,
      });

      setScreenStream(stream);
      setIsCapturing(true);

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
      }

      // Handle stream stop by user from browser bar
      stream.getVideoTracks()[0].onended = () => {
        handleStopScreenShare();
      };
    } catch (err: any) {
      console.warn('Screen share cancelled or failed:', err);
    }
  };

  const handleStopScreenShare = () => {
    if (screenStream) {
      screenStream.getTracks().forEach(track => track.stop());
      setScreenStream(null);
    }
    setIsCapturing(false);
  };

  const handleTakeSnapshot = () => {
    if (!videoRef.current) return;
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth || 1920;
    canvas.height = videoRef.current.videoHeight || 1080;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', 0.85);
      setLastSnapshotUrl(url);
    }
  };

  const handleScreenClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const clickXPercent = (e.clientX - rect.left) / rect.width;
    const clickYPercent = (e.clientY - rect.top) / rect.height;
    const realX = Math.round(clickXPercent * 1920);
    const realY = Math.round(clickYPercent * 1080);

    setMouseCoords({ x: realX, y: realY });
    setSimulatedClick({ x: realX, y: realY });
    setTimeout(() => setSimulatedClick(null), 1500);

    // If companion is online, dispatch click; if offline, inform operator honestly
    if (companionStatus.online) {
      onRequestCompanionMouse('click', realX, realY);
    } else {
      setAnalysisText('[Companion Offline] Mouse click registered in web preview at (' + realX + ', ' + realY + '), but physical OS input dispatch requires the desktop companion running on your PC (127.0.0.1:8765).');
    }
  };

  const handleAnalyzeScreen = async () => {
    setIsAnalyzing(true);
    let dataUrl = lastSnapshotUrl;

    if (!dataUrl && videoRef.current) {
      const canvas = document.createElement('canvas');
      canvas.width = videoRef.current.videoWidth || 1920;
      canvas.height = videoRef.current.videoHeight || 1080;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
        dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        setLastSnapshotUrl(dataUrl);
      }
    }

    // If still no frame, check if companion is online to grab physical screenshot
    if (!dataUrl && companionStatus.online) {
      try {
        const cResp = await fetch('/api/companion/proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: '/screen/capture', method: 'POST', body: { mode: 'full' } }),
        });
        if (cResp.ok) {
          const cData = await cResp.json();
          dataUrl = cData.data_url;
          setLastSnapshotUrl(dataUrl);
        }
      } catch (err) {
        console.warn('Companion screenshot grab failed:', err);
      }
    }

    if (!dataUrl) {
      setIsAnalyzing(false);
      setAnalysisText('No screen frame available. Click "Connect to My Computer" to share display, or start local companion on port 8765.');
      return;
    }

    try {
      const resp = await fetch('/api/vision/analyze-screen', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          screenshotDataUrl: dataUrl,
          userApproved: true,
          prompt: 'Inspect this display frame. Identify the active application, window title, any error dialogs or failure messages, and provide actionable resolution steps.'
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        setAnalysisText(`[${data.model}]\n${typeof data.analysis === 'string' ? data.analysis : JSON.stringify(data.analysis, null, 2)}`);
      } else {
        const err = await resp.json().catch(() => ({ error: 'Analysis failed' }));
        setAnalysisText(`Vision Analysis Error: ${err.error || 'Server rejected image'}`);
      }
    } catch (e: any) {
      setAnalysisText(`Screen analysis error: ${e.message || String(e)}`);
    } finally {
      setIsAnalyzing(false);
    }
  };

  useEffect(() => {
    return () => {
      if (screenStream) {
        screenStream.getTracks().forEach(track => track.stop());
      }
    };
  }, [screenStream]);

  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] bg-zinc-950 overflow-y-auto p-6 space-y-6">
      {/* Header and Connection Hub */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800/80 pb-5">
        <div>
          <div className="flex items-center space-x-2.5">
            <h1 className="text-xl font-bold tracking-tight text-zinc-100">Screen Access & Computer Control</h1>
            {isCapturing && (
              <span className="flex items-center space-x-1.5 px-2 py-0.5 rounded bg-rose-950 text-rose-400 font-mono text-[10px] border border-rose-800 animate-pulse">
                <span className="w-2 h-2 rounded-full bg-rose-500" />
                <span>SCREEN OBSERVATION ACTIVE</span>
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-400 mt-1 max-w-2xl">
            Grant permission to let OmniDesk observe your desktop screen, inspect errors, and perform authorized mouse and keyboard interactions via the desktop companion.
          </p>
        </div>

        <div className="flex items-center space-x-2.5">
          {/* Main Action Button */}
          {!isCapturing ? (
            <button
              onClick={handleConnectToComputer}
              className="flex items-center space-x-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-medium text-xs shadow-lg shadow-emerald-950/40 transition-all cursor-pointer"
            >
              <Monitor className="w-4 h-4" />
              <span className="font-semibold tracking-wide">Connect to My Computer</span>
            </button>
          ) : (
            <button
              onClick={handleStopScreenShare}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium border border-zinc-700 transition-colors cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 text-rose-400" />
              <span>Stop Screen Sharing</span>
            </button>
          )}

          <button
            onClick={onEmergencyStop}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium shadow-sm transition-colors cursor-pointer"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Emergency Stop</span>
          </button>
        </div>
      </div>

      {/* Security Architecture Notice */}
      <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-3.5 flex items-start space-x-3 text-xs">
        <Shield className="w-4 h-4 text-indigo-400 mt-0.5 shrink-0" />
        <div className="space-y-1 text-zinc-400">
          <p className="font-medium text-zinc-200">Local-First Zero-Telemetry Security Boundary</p>
          <p className="text-[11px] leading-relaxed">
            Screen observation operates strictly via browser permission dialogs or your local companion. OmniDesk never captures your screen secretly or runs background telemetry. Operating system mouse and keyboard actions are carried out locally by the companion at <code>127.0.0.1:8765</code> and require session or per-action approval.
          </p>
        </div>
      </div>

      {/* Main Viewport & Control Pad Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Screen Viewport */}
        <div className="lg:col-span-2 space-y-3">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="font-semibold text-zinc-200 flex items-center space-x-1.5">
              <Eye className="w-4 h-4 text-emerald-400" />
              <span>Workstation Screen Preview</span>
            </span>
            <div className="flex items-center space-x-2">
              {isCapturing && (
                <button
                  onClick={handleTakeSnapshot}
                  className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-medium flex items-center space-x-1 transition-colors cursor-pointer"
                >
                  <Camera className="w-3 h-3 text-indigo-400" />
                  <span>Capture Snapshot</span>
                </button>
              )}
              <span className="text-[11px] font-mono text-zinc-500">
                Cursor: ({mouseCoords.x}, {mouseCoords.y})
              </span>
            </div>
          </div>

          {/* Interactive Screen Display Canvas */}
          <div
            onClick={handleScreenClick}
            className="relative rounded-xl border border-zinc-800 bg-black aspect-video overflow-hidden flex items-center justify-center group select-none shadow-2xl cursor-crosshair"
          >
            {isCapturing ? (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-contain pointer-events-none"
                />

                {/* Simulated Click Target Overlay */}
                {simulatedClick && (
                  <div
                    style={{
                      left: `${(simulatedClick.x / 1920) * 100}%`,
                      top: `${(simulatedClick.y / 1080) * 100}%`,
                    }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full border-2 border-indigo-400 bg-indigo-500/30 animate-ping pointer-events-none"
                  />
                )}

                {/* Hover crosshairs indicator */}
                <div className="absolute top-2 left-2 bg-black/70 backdrop-blur-sm px-2 py-1 rounded border border-zinc-700 text-[10px] text-zinc-300 font-mono pointer-events-none">
                  Click viewport to test mouse action
                </div>
              </>
            ) : lastSnapshotUrl ? (
              <img
                src={lastSnapshotUrl}
                alt="Captured workstation screen"
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="flex flex-col items-center justify-center p-8 text-center space-y-3">
                <div className="w-12 h-12 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-500">
                  <Monitor className="w-6 h-6" />
                </div>
                <div className="space-y-1 max-w-sm">
                  <h3 className="font-semibold text-zinc-300 text-xs">Screen Stream Inactive</h3>
                  <p className="text-[11px] text-zinc-500">
                    Click &quot;Connect to My Computer&quot; to authorize display observation. You can select an entire monitor or a specific application window.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Quick AI Screen Commands */}
          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            <span className="text-zinc-500 text-[11px] font-medium">Quick Prompts:</span>
            <button
              onClick={() => onSendAgentCommand('Analyze the error on my screen and tell me what is wrong.')}
              className="px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 text-[11px] transition-colors cursor-pointer"
            >
              &quot;Analyze error on screen&quot;
            </button>
            <button
              onClick={() => onSendAgentCommand('Explain what is currently happening on my screen.')}
              className="px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 text-[11px] transition-colors cursor-pointer"
            >
              &quot;Explain screen content&quot;
            </button>
            <button
              onClick={handleAnalyzeScreen}
              disabled={isAnalyzing}
              className="px-2.5 py-1 rounded-md bg-indigo-950/60 hover:bg-indigo-900/60 border border-indigo-800/80 text-indigo-300 text-[11px] font-medium flex items-center space-x-1 transition-colors cursor-pointer"
            >
              <Sparkles className="w-3 h-3" />
              <span>{isAnalyzing ? 'Analyzing...' : 'Run Vision Diagnostics'}</span>
            </button>
          </div>

          {/* Analysis Result Card if triggered */}
          {analysisText && (
            <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-4 text-xs space-y-2">
              <div className="flex items-center justify-between text-zinc-300 font-semibold">
                <span className="flex items-center space-x-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Agent Vision Analysis</span>
                </span>
                <button
                  onClick={() => setAnalysisText(null)}
                  className="text-zinc-500 hover:text-zinc-300 cursor-pointer"
                >
                  ✕
                </button>
              </div>
              <pre className="text-zinc-300 text-[11px] whitespace-pre-wrap font-mono bg-zinc-950 p-2.5 rounded border border-zinc-800/80">
                {analysisText}
              </pre>
            </div>
          )}
        </div>

        {/* Right 1 Col: Desktop Interaction Pad */}
        <div className="space-y-4">
          {/* Companion Interaction Pad */}
          <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-4 space-y-3.5 text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2 text-zinc-200 font-semibold">
                <MousePointer className="w-4 h-4 text-indigo-400" />
                <span>Physical Desktop Control</span>
              </div>
              <span
                className={`text-[10px] px-2 py-0.5 rounded font-mono ${
                  companionStatus.online ? 'bg-emerald-950 text-emerald-400 border border-emerald-800' : 'bg-zinc-800 text-zinc-400'
                }`}
              >
                {companionStatus.online ? 'BRIDGE ONLINE' : 'COMPANION IDLE'}
              </span>
            </div>

            <p className="text-[11px] text-zinc-400">
              Interactive test controls for authorized mouse coordinates and keyboard input.
            </p>

            {!companionStatus.online && (
              <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-800/60 text-amber-300 text-[11px] space-y-1.5">
                <div className="font-semibold flex items-center space-x-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Companion Bridge Offline</span>
                </div>
                <p className="text-zinc-400 text-[10px] leading-relaxed">
                  Physical mouse &amp; keyboard actions cannot execute until the companion service is running on your workstation at <code>127.0.0.1:8765</code>.
                </p>
                <a
                  href="/api/download/companion-bat"
                  download="start.bat"
                  className="inline-flex items-center space-x-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-indigo-300 font-medium text-[10px] transition-colors"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Download Windows Launcher (start.bat)</span>
                </a>
              </div>
            )}

            {/* Mouse Coordinates Form */}
            <div className="space-y-2 pt-1">
              <label className="text-[11px] text-zinc-400 font-medium">Target Coordinates (X, Y)</label>
              <div className="grid grid-cols-2 gap-2 font-mono">
                <input
                  type="number"
                  value={mouseCoords.x}
                  onChange={e => setMouseCoords({ ...mouseCoords, x: parseInt(e.target.value, 10) || 0 })}
                  placeholder="X"
                  className="bg-zinc-950 border border-zinc-800 rounded px-2.5 py-1 text-zinc-200 focus:outline-none focus:border-indigo-500"
                />
                <input
                  type="number"
                  value={mouseCoords.y}
                  onChange={e => setMouseCoords({ ...mouseCoords, y: parseInt(e.target.value, 10) || 0 })}
                  placeholder="Y"
                  className="bg-zinc-950 border border-zinc-800 rounded px-2.5 py-1 text-zinc-200 focus:outline-none focus:border-indigo-500"
                />
              </div>

              {/* Mouse Action Buttons */}
              <div className="grid grid-cols-3 gap-1.5 pt-1">
                <button
                  onClick={() => onRequestCompanionMouse('click', mouseCoords.x, mouseCoords.y)}
                  className="py-1.5 px-2 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium text-[11px] transition-colors cursor-pointer"
                >
                  Left Click
                </button>
                <button
                  onClick={() => onRequestCompanionMouse('right_click', mouseCoords.x, mouseCoords.y)}
                  className="py-1.5 px-2 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium text-[11px] transition-colors cursor-pointer"
                >
                  Right Click
                </button>
                <button
                  onClick={() => onRequestCompanionMouse('double_click', mouseCoords.x, mouseCoords.y)}
                  className="py-1.5 px-2 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium text-[11px] transition-colors cursor-pointer"
                >
                  Double Click
                </button>
              </div>
            </div>

            {/* Keyboard Input Section */}
            <div className="space-y-2 pt-2 border-t border-zinc-800">
              <label className="text-[11px] text-zinc-400 font-medium flex items-center space-x-1.5">
                <Keyboard className="w-3.5 h-3.5 text-indigo-400" />
                <span>Simulate Keyboard Input</span>
              </label>

              <div className="flex items-center space-x-2">
                <input
                  type="text"
                  value={keyboardText}
                  onChange={e => setKeyboardText(e.target.value)}
                  placeholder="Type text to send to active window..."
                  className="flex-1 bg-zinc-950 border border-zinc-800 rounded px-2.5 py-1.5 text-zinc-200 text-xs focus:outline-none focus:border-indigo-500 font-mono"
                />
                <button
                  onClick={() => {
                    if (keyboardText) {
                      onRequestCompanionKeyboard('type', keyboardText);
                      setKeyboardText('');
                    }
                  }}
                  className="px-3 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-xs shadow-sm transition-colors cursor-pointer"
                >
                  Type
                </button>
              </div>

              {/* Common Hotkeys */}
              <div className="flex items-center space-x-1.5 pt-1">
                <span className="text-[10px] text-zinc-500">Send Key:</span>
                {['Enter', 'Tab', 'Escape', 'Backspace'].map(key => (
                  <button
                    key={key}
                    onClick={() => onRequestCompanionKeyboard('press', undefined, key)}
                    className="px-2 py-0.5 rounded bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-[10px] text-zinc-300 font-mono cursor-pointer"
                  >
                    {key}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Active Permission Rules Card */}
          <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl p-4 space-y-2.5 text-xs text-zinc-400">
            <h3 className="font-semibold text-zinc-200 flex items-center space-x-1.5">
              <Shield className="w-3.5 h-3.5 text-indigo-400" />
              <span>Permission Guardrails</span>
            </h3>
            <ul className="space-y-1.5 text-[11px]">
              <li className="flex items-center space-x-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>PyAutoGUI Fail-Safe active (slam mouse into corner)</span>
              </li>
              <li className="flex items-center space-x-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Zero telemetry: loopback 127.0.0.1 traffic only</span>
              </li>
              <li className="flex items-center space-x-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Sensitive operations require interactive approval</span>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
