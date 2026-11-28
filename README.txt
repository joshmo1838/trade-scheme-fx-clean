TRADE SCHEME FX — BLOCKLY VIDEO RECONSTRUCTION

Contents
- TradeSchemeFX_EvenOdd_Visible_Workspace.xml: Blockly XML for the standard Deriv Bot workspace, using the settings that are legible in the video.
- Reference/Source_Block_Capture.svg.xml: the uploaded block capture, preserved as reference. It is SVG markup, not an importable Blockly workspace file.

Visible settings transcribed from the recording
- Volatility 25 Index, Even/Odd, Both, 1-minute candle interval.
- Alternate-market scan and auto-scan are unchecked in the recording.
- Virtual Hook is unchecked in the recording.
- Restart buy/sell on error is unchecked; restart last trade on error is checked.
- Stake 400 USD, Martingale 2, Take Profit 700, Stop Loss 10000, Runs 0, Entry Signal false, Recovery Strategy 1, Recovery Confirmation Digits 2, Recovery Mode false.
- Duration 1 tick; stake variable Stake.
- Recovery Mode is set from the last contract result and reset to false after a win.

Important completeness note
The recording does not show the full contents of its custom Analysis Logic, Virtual Hook settings, purchase conditions, or session profit/loss stop logic. The XML preserves the visible settings and standard Deriv recovery blocks, but it does not claim to be an exact executable copy of those hidden custom blocks. The Stake, Martingale, Take Profit, and Stop Loss variables are copied as displayed; the video’s custom execution rules that use them are not visible here. Review in a verified virtual Demo workspace and do not run it on a real-money account.

Import
In the Trade Scheme FX Blockly editor, use its Load/import control to select the XML file. If the editor rejects it, the visible reference capture is not a substitute for a native XML export from the original workspace.
