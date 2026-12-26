/* Move Better design kit: icons, illustrations and small shared UI helpers.
   Icons: Lucide (ISC licence, https://lucide.dev, see LICENSES-ui.md). Illustrations: made for Move Better, no third-party assets.
   This file adds visuals only. It does not call the API and does not change any feature. */
(function () {
  'use strict';
  var ICONS = {"circle-plus":"<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M8 12h8\"/><path d=\"M12 8v8\"/>","lock-keyhole":"<circle cx=\"12\" cy=\"16\" r=\"1\"/><rect x=\"3\" y=\"10\" width=\"18\" height=\"12\" rx=\"2\"/><path d=\"M7 10V7a5 5 0 0 1 10 0v3\"/>","arrow-left-right":"<path d=\"M8 3 4 7l4 4\"/><path d=\"M4 7h16\"/><path d=\"m16 21 4-4-4-4\"/><path d=\"M20 17H4\"/>","folder-open":"<path d=\"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2\" />","chart-no-axes-combined":"<path d=\"M12 16v5\" /><path d=\"M16 14v7\" /><path d=\"M20 10v11\" /><path d=\"m22 3-8.646 8.646a.5.5 0 0 1-.708 0L9.354 8.354a.5.5 0 0 0-.707 0L2 15\" /><path d=\"M4 18v3\" /><path d=\"M8 14v7\" />","bell":"<path d=\"M10.268 21a2 2 0 0 0 3.464 0\" /><path d=\"M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326\" />","star":"<path d=\"M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z\" />","send":"<path d=\"M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z\" /><path d=\"m21.854 2.147-10.94 10.939\" />","flag":"<path d=\"M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z\" /><line x1=\"4\" x2=\"4\" y1=\"22\" y2=\"15\" />","share-2":"<circle cx=\"18\" cy=\"5\" r=\"3\" /><circle cx=\"6\" cy=\"12\" r=\"3\" /><circle cx=\"18\" cy=\"19\" r=\"3\" /><line x1=\"8.59\" x2=\"15.42\" y1=\"13.51\" y2=\"17.49\" /><line x1=\"15.41\" x2=\"8.59\" y1=\"6.51\" y2=\"10.49\" />","trending-down":"<polyline points=\"22 17 13.5 8.5 8.5 13.5 2 7\" /><polyline points=\"16 17 22 17 22 11\" />","link":"<path d=\"M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71\" /><path d=\"M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71\" />","receipt-indian-rupee":"<path d=\"M4 3a1 1 0 0 1 1-1 1.3 1.3 0 0 1 .7.2l.933.6a1.3 1.3 0 0 0 1.4 0l.934-.6a1.3 1.3 0 0 1 1.4 0l.933.6a1.3 1.3 0 0 0 1.4 0l.933-.6a1.3 1.3 0 0 1 1.4 0l.934.6a1.3 1.3 0 0 0 1.4 0l.933-.6A1.3 1.3 0 0 1 19 2a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1 1.3 1.3 0 0 1-.7-.2l-.933-.6a1.3 1.3 0 0 0-1.4 0l-.934.6a1.3 1.3 0 0 1-1.4 0l-.933-.6a1.3 1.3 0 0 0-1.4 0l-.933.6a1.3 1.3 0 0 1-1.4 0l-.934-.6a1.3 1.3 0 0 0-1.4 0l-.933.6a1.3 1.3 0 0 1-.7.2 1 1 0 0 1-1-1z\"/> <path d=\"M8 11h8\"/> <path d=\"M8 7h8\"/> <path d=\"M9 7a4 4 0 0 1 0 8H8l3 2\"/>","mail":"<path d=\"m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7\"/> <rect x=\"2\" y=\"4\" width=\"20\" height=\"16\" rx=\"2\"/>","indian-rupee":"<path d=\"m14 20-8-8h4c5.333 0 5.333-8 0-8\"/> <path d=\"M6 4h12\"/> <path d=\"M6 8h12\"/>","ban":"<circle cx=\"12\" cy=\"12\" r=\"10\"/> <path d=\"M4.929 4.929 19.07 19.071\"/>","house":"<path d=\"M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8\"/> <path d=\"M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z\"/>","user-plus":"<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\"/> <circle cx=\"9\" cy=\"7\" r=\"4\"/> <line x1=\"19\" x2=\"19\" y1=\"8\" y2=\"14\"/> <line x1=\"22\" x2=\"16\" y1=\"11\" y2=\"11\"/>","clipboard-list":"<rect width=\"8\" height=\"4\" x=\"8\" y=\"2\" rx=\"1\" ry=\"1\"/> <path d=\"M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2\"/> <path d=\"M12 11h4\"/> <path d=\"M12 16h4\"/> <path d=\"M8 11h.01\"/> <path d=\"M8 16h.01\"/>","clipboard-check":"<rect width=\"8\" height=\"4\" x=\"8\" y=\"2\" rx=\"1\" ry=\"1\"/> <path d=\"M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2\"/> <path d=\"m9 14 2 2 4-4\"/>","file-text":"<path d=\"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z\"/> <path d=\"M14 2v4a2 2 0 0 0 2 2h4\"/> <path d=\"M10 9H8\"/> <path d=\"M16 13H8\"/> <path d=\"M16 17H8\"/>","ellipsis":"<circle cx=\"12\" cy=\"12\" r=\"1\"/> <circle cx=\"19\" cy=\"12\" r=\"1\"/> <circle cx=\"5\" cy=\"12\" r=\"1\"/>","shield-check":"<path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\"/> <path d=\"m9 12 2 2 4-4\"/>","building-2":"<path d=\"M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z\"/> <path d=\"M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2\"/> <path d=\"M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2\"/> <path d=\"M10 6h4\"/> <path d=\"M10 10h4\"/> <path d=\"M10 14h4\"/> <path d=\"M10 18h4\"/>","users":"<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\"/> <circle cx=\"9\" cy=\"7\" r=\"4\"/> <path d=\"M22 21v-2a4 4 0 0 0-3-3.87\"/> <path d=\"M16 3.13a4 4 0 0 1 0 7.75\"/>","monitor-smartphone":"<path d=\"M18 8V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h8\"/> <path d=\"M10 19v-3.96 3.15\"/> <path d=\"M7 19h5\"/> <rect width=\"6\" height=\"10\" x=\"16\" y=\"12\" rx=\"2\"/>","log-out":"<path d=\"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4\"/> <polyline points=\"16 17 21 12 16 7\"/> <line x1=\"21\" x2=\"9\" y1=\"12\" y2=\"12\"/>","circle-help":"<circle cx=\"12\" cy=\"12\" r=\"10\"/> <path d=\"M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3\"/> <path d=\"M12 17h.01\"/>","calendar":"<path d=\"M8 2v4\"/> <path d=\"M16 2v4\"/> <rect width=\"18\" height=\"18\" x=\"3\" y=\"4\" rx=\"2\"/> <path d=\"M3 10h18\"/>","calendar-days":"<path d=\"M8 2v4\"/> <path d=\"M16 2v4\"/> <rect width=\"18\" height=\"18\" x=\"3\" y=\"4\" rx=\"2\"/> <path d=\"M3 10h18\"/> <path d=\"M8 14h.01\"/> <path d=\"M12 14h.01\"/> <path d=\"M16 14h.01\"/> <path d=\"M8 18h.01\"/> <path d=\"M12 18h.01\"/> <path d=\"M16 18h.01\"/>","calendar-clock":"<path d=\"M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5\"/> <path d=\"M16 2v4\"/> <path d=\"M8 2v4\"/> <path d=\"M3 10h5\"/> <path d=\"M17.5 17.5 16 16.3V14\"/> <circle cx=\"16\" cy=\"16\" r=\"6\"/>","activity":"<path d=\"M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2\"/>","heart-pulse":"<path d=\"M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z\"/> <path d=\"M3.22 12H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27\"/>","stethoscope":"<path d=\"M11 2v2\"/> <path d=\"M5 2v2\"/> <path d=\"M5 3H4a2 2 0 0 0-2 2v4a6 6 0 0 0 12 0V5a2 2 0 0 0-2-2h-1\"/> <path d=\"M8 15a6 6 0 0 0 12 0v-3\"/> <circle cx=\"20\" cy=\"10\" r=\"2\"/>","sparkles":"<path d=\"M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z\"/> <path d=\"M20 3v4\"/> <path d=\"M22 5h-4\"/> <path d=\"M4 17v2\"/> <path d=\"M5 18H3\"/>","bot":"<path d=\"M12 8V4H8\"/> <rect width=\"16\" height=\"12\" x=\"4\" y=\"8\" rx=\"2\"/> <path d=\"M2 14h2\"/> <path d=\"M20 14h2\"/> <path d=\"M15 13v2\"/> <path d=\"M9 13v2\"/>","message-square-text":"<path d=\"M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z\"/> <path d=\"M13 8H7\"/> <path d=\"M17 12H7\"/>","file-down":"<path d=\"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z\"/> <path d=\"M14 2v4a2 2 0 0 0 2 2h4\"/> <path d=\"M12 18v-6\"/> <path d=\"m9 15 3 3 3-3\"/>","trash-2":"<path d=\"M3 6h18\"/> <path d=\"M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6\"/> <path d=\"M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2\"/> <line x1=\"10\" x2=\"10\" y1=\"11\" y2=\"17\"/> <line x1=\"14\" x2=\"14\" y1=\"11\" y2=\"17\"/>","search":"<circle cx=\"11\" cy=\"11\" r=\"8\"/> <path d=\"m21 21-4.3-4.3\"/>","chevron-right":"<path d=\"m9 18 6-6-6-6\"/>","chevron-left":"<path d=\"m15 18-6-6 6-6\"/>","x":"<path d=\"M18 6 6 18\"/> <path d=\"m6 6 12 12\"/>","check":"<path d=\"M20 6 9 17l-5-5\"/>","circle-check":"<circle cx=\"12\" cy=\"12\" r=\"10\"/> <path d=\"m9 12 2 2 4-4\"/>","triangle-alert":"<path d=\"m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3\"/> <path d=\"M12 9v4\"/> <path d=\"M12 17h.01\"/>","info":"<circle cx=\"12\" cy=\"12\" r=\"10\"/> <path d=\"M12 16v-4\"/> <path d=\"M12 8h.01\"/>","circle-x":"<circle cx=\"12\" cy=\"12\" r=\"10\"/> <path d=\"m15 9-6 6\"/> <path d=\"m9 9 6 6\"/>","mic":"<path d=\"M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z\"/> <path d=\"M19 10v2a7 7 0 0 1-14 0v-2\"/> <line x1=\"12\" x2=\"12\" y1=\"19\" y2=\"22\"/>","pencil":"<path d=\"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z\"/> <path d=\"m15 5 4 4\"/>","circle-play":"<circle cx=\"12\" cy=\"12\" r=\"10\"/> <polygon points=\"10 8 16 12 10 16 10 8\"/>","route":"<circle cx=\"6\" cy=\"19\" r=\"3\"/> <path d=\"M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15\"/> <circle cx=\"18\" cy=\"5\" r=\"3\"/>","dumbbell":"<path d=\"M14.4 14.4 9.6 9.6\"/> <path d=\"M18.657 21.485a2 2 0 1 1-2.829-2.828l-1.767 1.768a2 2 0 1 1-2.829-2.829l6.364-6.364a2 2 0 1 1 2.829 2.829l-1.768 1.767a2 2 0 1 1 2.828 2.829z\"/> <path d=\"m21.5 21.5-1.4-1.4\"/> <path d=\"M3.9 3.9 2.5 2.5\"/> <path d=\"M6.404 12.768a2 2 0 1 1-2.829-2.829l1.768-1.767a2 2 0 1 1-2.828-2.829l2.828-2.828a2 2 0 1 1 2.829 2.828l1.767-1.768a2 2 0 1 1 2.829 2.829z\"/>","bone":"<path d=\"M17 10c.7-.7 1.69 0 2.5 0a2.5 2.5 0 1 0 0-5 .5.5 0 0 1-.5-.5 2.5 2.5 0 1 0-5 0c0 .81.7 1.8 0 2.5l-7 7c-.7.7-1.69 0-2.5 0a2.5 2.5 0 0 0 0 5c.28 0 .5.22.5.5a2.5 2.5 0 1 0 5 0c0-.81-.7-1.8 0-2.5Z\"/>","clock":"<circle cx=\"12\" cy=\"12\" r=\"10\"/> <polyline points=\"12 6 12 12 16 14\"/>","user":"<path d=\"M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2\"/> <circle cx=\"12\" cy=\"7\" r=\"4\"/>","phone":"<path d=\"M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z\"/>","map-pin":"<path d=\"M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0\"/> <circle cx=\"12\" cy=\"10\" r=\"3\"/>","refresh-cw":"<path d=\"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8\"/> <path d=\"M21 3v5h-5\"/> <path d=\"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16\"/> <path d=\"M8 16H3v5\"/>","compass":"<path d=\"m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z\"/> <circle cx=\"12\" cy=\"12\" r=\"10\"/>","lightbulb":"<path d=\"M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5\"/> <path d=\"M9 18h6\"/> <path d=\"M10 22h4\"/>","book-open":"<path d=\"M12 7v14\"/> <path d=\"M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z\"/>","rotate-ccw":"<path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\"/> <path d=\"M3 3v5h5\"/>","layout-dashboard":"<rect width=\"7\" height=\"9\" x=\"3\" y=\"3\" rx=\"1\"/> <rect width=\"7\" height=\"5\" x=\"14\" y=\"3\" rx=\"1\"/> <rect width=\"7\" height=\"9\" x=\"14\" y=\"12\" rx=\"1\"/> <rect width=\"7\" height=\"5\" x=\"3\" y=\"16\" rx=\"1\"/>","footprints":"<path d=\"M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z\"/> <path d=\"M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z\"/> <path d=\"M16 17h4\"/> <path d=\"M4 13h4\"/>","hand-heart":"<path d=\"M11 14h2a2 2 0 1 0 0-4h-3c-.6 0-1.1.2-1.4.6L3 16\"/> <path d=\"m7 20 1.6-1.4c.3-.4.8-.6 1.4-.6h4c1.1 0 2.1-.4 2.8-1.2l4.6-4.4a2 2 0 0 0-2.75-2.91l-4.2 3.9\"/> <path d=\"m2 15 6 6\"/> <path d=\"M19.5 8.5c.7-.7 1.5-1.6 1.5-2.7A2.73 2.73 0 0 0 16 4a2.78 2.78 0 0 0-5 1.8c0 1.2.8 2 1.5 2.8L16 12Z\"/>","trending-up":"<polyline points=\"22 7 13.5 15.5 8.5 10.5 2 17\"/> <polyline points=\"16 7 22 7 22 13\"/>","list-checks":"<path d=\"m3 17 2 2 4-4\"/> <path d=\"m3 7 2 2 4-4\"/> <path d=\"M13 6h8\"/> <path d=\"M13 12h8\"/> <path d=\"M13 18h8\"/>","notebook-pen":"<path d=\"M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4\"/> <path d=\"M2 6h4\"/> <path d=\"M2 10h4\"/> <path d=\"M2 14h4\"/> <path d=\"M2 18h4\"/> <path d=\"M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z\"/>","clipboard-pen-line":"<rect width=\"8\" height=\"4\" x=\"8\" y=\"2\" rx=\"1\"/> <path d=\"M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-.5\"/> <path d=\"M16 4h2a2 2 0 0 1 1.73 1\"/> <path d=\"M8 18h1\"/> <path d=\"M21.378 12.626a1 1 0 0 0-3.004-3.004l-4.01 4.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z\"/>","scan-text":"<path d=\"M3 7V5a2 2 0 0 1 2-2h2\" /> <path d=\"M17 3h2a2 2 0 0 1 2 2v2\" /> <path d=\"M21 17v2a2 2 0 0 1-2 2h-2\" /> <path d=\"M7 21H5a2 2 0 0 1-2-2v-2\" /> <path d=\"M7 8h8\" /> <path d=\"M7 12h10\" /> <path d=\"M7 16h6\" />","camera":"<path d=\"M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z\" /> <circle cx=\"12\" cy=\"13\" r=\"3\" />","images":"<path d=\"M18 22H4a2 2 0 0 1-2-2V6\" /> <path d=\"m22 13-1.296-1.296a2.41 2.41 0 0 0-3.408 0L11 18\" /> <circle cx=\"12\" cy=\"8\" r=\"2\" /> <rect width=\"16\" height=\"16\" x=\"6\" y=\"2\" rx=\"2\" />","zap":"<path d=\"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z\" />","flashlight":"<path d=\"M18 6c0 2-2 2-2 4v10a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V10c0-2-2-2-2-4V2h12z\" /> <line x1=\"6\" x2=\"18\" y1=\"6\" y2=\"6\" /> <line x1=\"12\" x2=\"12\" y1=\"12\" y2=\"12\" />","arrow-left":"<path d=\"m12 19-7-7 7-7\" /> <path d=\"M19 12H5\" />","arrow-right":"<path d=\"M5 12h14\" /> <path d=\"m12 5 7 7-7 7\" />","plus":"<path d=\"M5 12h14\" /> <path d=\"M12 5v14\" />","eye":"<path d=\"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>","eye-off":"<path d=\"M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49\"/><path d=\"M14.084 14.158a3 3 0 0 1-4.242-4.242\"/><path d=\"M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143\"/><path d=\"m2 2 20 20\"/>","lock":"<rect width=\"18\" height=\"11\" x=\"3\" y=\"11\" rx=\"2\" ry=\"2\"/><path d=\"M7 11V7a5 5 0 0 1 10 0v4\"/>","grip-vertical":"<circle cx=\"9\" cy=\"12\" r=\"1\"/><circle cx=\"9\" cy=\"5\" r=\"1\"/><circle cx=\"9\" cy=\"19\" r=\"1\"/><circle cx=\"15\" cy=\"12\" r=\"1\"/><circle cx=\"15\" cy=\"5\" r=\"1\"/><circle cx=\"15\" cy=\"19\" r=\"1\"/>","chevron-up":"<path d=\"m18 15-6-6-6 6\"/>","chevron-down":"<path d=\"m6 9 6 6 6-6\"/>","minus":"<path d=\"M5 12h14\"/>","undo-2":"<path d=\"M9 14 4 9l5-5\"/><path d=\"M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11\"/>","redo-2":"<path d=\"m15 14 5-5-5-5\"/><path d=\"M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13\"/>","layout-template":"<rect width=\"18\" height=\"7\" x=\"3\" y=\"3\" rx=\"1\"/><rect width=\"9\" height=\"7\" x=\"3\" y=\"14\" rx=\"1\"/><rect width=\"5\" height=\"7\" x=\"16\" y=\"14\" rx=\"1\"/>","palette":"<circle cx=\"13.5\" cy=\"6.5\" r=\".5\" fill=\"currentColor\"/><circle cx=\"17.5\" cy=\"10.5\" r=\".5\" fill=\"currentColor\"/><circle cx=\"8.5\" cy=\"7.5\" r=\".5\" fill=\"currentColor\"/><circle cx=\"6.5\" cy=\"12.5\" r=\".5\" fill=\"currentColor\"/><path d=\"M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z\"/>","history":"<path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\"/><path d=\"M3 3v5h5\"/><path d=\"M12 7v5l4 2\"/>","copy":"<rect width=\"14\" height=\"14\" x=\"8\" y=\"8\" rx=\"2\" ry=\"2\"/><path d=\"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2\"/>","save":"<path d=\"M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z\"/><path d=\"M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7\"/><path d=\"M7 3v4a1 1 0 0 0 1 1h7\"/>","signature":"<path d=\"m21 17-2.156-1.868A.5.5 0 0 0 18 15.5v.5a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1c0-2.545-3.991-3.97-8.5-4a1 1 0 0 0 0 5c4.153 0 4.745-11.295 5.708-13.5a2.5 2.5 0 1 1 3.31 3.284\"/><path d=\"M3 21h18\"/>","braces":"<path d=\"M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1\"/><path d=\"M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1\"/>","settings-2":"<path d=\"M20 7h-9\"/><path d=\"M14 17H5\"/><circle cx=\"17\" cy=\"17\" r=\"3\"/><circle cx=\"7\" cy=\"7\" r=\"3\"/>","type":"<polyline points=\"4 7 4 4 20 4 20 7\"/><line x1=\"9\" x2=\"15\" y1=\"20\" y2=\"20\"/><line x1=\"12\" x2=\"12\" y1=\"4\" y2=\"20\"/>"};

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** <svg> markup for a Lucide icon. */
  function icon(name, size, cls) {
    var body = ICONS[name] || ICONS['info'];
    size = size || 20;
    return '<svg class="ds-ic' + (cls ? ' ' + cls : '') + '" width="' + size + '" height="' + size +
      '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + body + '</svg>';
  }

  /* ---------- Illustrations (flat, calm, clinical; drawn for Move Better) ---------- */
  var SKIN = '#E9B994', HAIR = '#22343C', SHIRT = 'var(--ds-p-700)', PANTS = '#1F3A4D';
  function limb(d, color, w) { return '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="' + w + '" stroke-linecap="round" stroke-linejoin="round"/>'; }
  function figureReach(x, y, s) {   // standing side-stretch, one arm reaching overhead
    return '<g transform="translate(' + x + ' ' + y + ') scale(' + (s || 1) + ')">' +
      limb('M-4 50 L-10 82 L-14 116', PANTS, 15) + limb('M4 50 L18 82 L28 116', PANTS, 15) +
      '<path d="M-16 120 h12" stroke="' + HAIR + '" stroke-width="7" stroke-linecap="round"/><path d="M24 120 h12" stroke="' + HAIR + '" stroke-width="7" stroke-linecap="round"/>' +
      limb('M-6 6 L-20 26 L-8 42', SHIRT, 10) + '<circle cx="-8" cy="43" r="5" fill="' + SKIN + '"/>' +
      limb('M2 0 L0 50', SHIRT, 24) +
      limb('M8 4 L26 -14 L24 -42', SHIRT, 10) + '<circle cx="24" cy="-44" r="5" fill="' + SKIN + '"/>' +
      '<rect x="-3" y="-14" width="8" height="10" rx="3" fill="' + SKIN + '"/>' +
      '<circle cx="1" cy="-24" r="13" fill="' + SKIN + '"/><path d="M-12 -26 a13 13 0 0 1 26 -2 c-6 -4 -14 -4 -20 2 c-2 2 -4 3 -6 0z" fill="' + HAIR + '"/>' +
      '</g>';
  }
  function figureLunge(x, y, s) {   // forward lunge, arms forward: rehab / strength
    return '<g transform="translate(' + x + ' ' + y + ') scale(' + (s || 1) + ')">' +
      limb('M2 52 L36 86 L58 104', PANTS, 15) + '<path d="M56 108 l14 -2" stroke="' + HAIR + '" stroke-width="7" stroke-linecap="round"/>' +
      limb('M-2 52 L-34 56 L-36 106', PANTS, 15) + '<path d="M-44 110 h14" stroke="' + HAIR + '" stroke-width="7" stroke-linecap="round"/>' +
      limb('M0 2 L0 52', SHIRT, 24) +
      limb('M2 8 L26 12 L48 8', SHIRT, 10) + '<circle cx="50" cy="8" r="5" fill="' + SKIN + '"/>' +
      '<rect x="-4" y="-12" width="8" height="10" rx="3" fill="' + SKIN + '"/>' +
      '<circle cx="0" cy="-22" r="13" fill="' + SKIN + '"/><path d="M-13 -24 a13 13 0 0 1 26 -2 c-6 -4 -14 -4 -20 2 c-2 2 -4 3 -6 0z" fill="' + HAIR + '"/>' +
      '</g>';
  }
  function figureTherapist(x, y, s) { // clinician with clipboard
    return '<g transform="translate(' + x + ' ' + y + ') scale(' + (s || 1) + ')">' +
      limb('M-5 52 L-7 116', PANTS, 15) + limb('M5 52 L7 116', PANTS, 15) +
      '<path d="M-16 120 h12 M4 120 h12" stroke="' + HAIR + '" stroke-width="7" stroke-linecap="round"/>' +
      '<path d="M-16 0 h32 l4 58 h-40z" fill="#FFFFFF" stroke="#CDE0EC" stroke-width="2" stroke-linejoin="round"/>' +
      '<path d="M-6 0 l6 14 l6 -14" fill="none" stroke="var(--ds-s-500)" stroke-width="3" stroke-linejoin="round"/>' +
      '<path d="M-10 4 c-6 10 -4 18 2 22 c6 4 6 10 6 14" fill="none" stroke="var(--ds-s-600)" stroke-width="2.5" stroke-linecap="round"/><circle cx="-2" cy="42" r="3.5" fill="var(--ds-s-600)"/>' +
      limb('M14 6 L24 28 L10 38', '#FFFFFF', 10) +
      '<rect x="-14" y="24" width="22" height="28" rx="3" fill="var(--ds-p-100)" stroke="var(--ds-p-700)" stroke-width="2"/><path d="M-9 32 h12 M-9 38 h12 M-9 44 h8" stroke="var(--ds-p-700)" stroke-width="2" stroke-linecap="round"/>' +
      '<circle cx="9" cy="38" r="5" fill="' + SKIN + '"/>' +
      '<rect x="-4" y="-12" width="8" height="10" rx="3" fill="' + SKIN + '"/>' +
      '<circle cx="0" cy="-22" r="13" fill="' + SKIN + '"/><path d="M-13 -22 c0 -12 8 -15 14 -15 c8 0 13 5 12 14 c-3 -5 -9 -8 -16 -6 c-4 1 -7 3 -10 7z" fill="' + HAIR + '"/>' +
      '</g>';
  }
  function leaves(x, y, s) {
    return '<g transform="translate(' + x + ' ' + y + ') scale(' + (s || 1) + ')">' +
      '<path d="M0 0 C-2 -20 -2 -40 4 -62" stroke="var(--ds-p-700)" stroke-width="2.5" fill="none" stroke-linecap="round"/>' +
      '<path d="M2 -30 C-14 -34 -22 -46 -20 -58 C-8 -54 0 -44 2 -30z" fill="var(--ds-p-400)"/>' +
      '<path d="M3 -44 C16 -48 24 -60 22 -72 C10 -68 3 -58 3 -44z" fill="var(--ds-p-500)"/>' +
      '<path d="M1 -14 C14 -16 22 -26 22 -36 C10 -34 2 -26 1 -14z" fill="var(--ds-p-200)"/>' +
      '<path d="M-10 0 h22 l-3 16 h-16z" fill="#F2796B"/></g>';
  }
  function pulse(y, color, op) {
    return '<path d="M40 ' + y + ' H92 l8 -16 l10 30 l10 -40 l10 34 l6 -8 H290" fill="none" stroke="' + color + '" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" opacity="' + op + '"/>';
  }
  function wrap(body, label) {
    return '<svg class="ds-art" viewBox="0 0 320 210" role="img" aria-label="' + label + '" xmlns="http://www.w3.org/2000/svg">' + body + '</svg>';
  }
  var ART = {
    hero: function () {
      return wrap('<ellipse cx="170" cy="112" rx="132" ry="90" fill="var(--ds-p-75)"/><circle cx="262" cy="46" r="26" fill="var(--ds-s-100)"/>' +
        pulse(96, '#F2796B', .55) + '<rect x="96" y="186" width="160" height="9" rx="4.5" fill="var(--ds-p-200)"/>' +
        figureReach(176, 66, 1) + leaves(270, 186, .9) +
        '<g transform="translate(64 150)"><rect x="-4" y="12" width="40" height="8" rx="4" fill="#1F3A4D"/><rect x="-12" y="4" width="10" height="24" rx="4" fill="var(--ds-s-500)"/><rect x="34" y="4" width="10" height="24" rx="4" fill="var(--ds-s-500)"/></g>', 'Patient doing a guided stretch');
    },
    welcome: function () {
      return wrap('<ellipse cx="160" cy="112" rx="140" ry="92" fill="var(--ds-p-75)"/><circle cx="56" cy="50" r="20" fill="#FFE9E4"/><circle cx="276" cy="58" r="14" fill="var(--ds-s-100)"/>' +
        pulse(102, 'var(--ds-p-500)', .35) + '<rect x="40" y="186" width="240" height="9" rx="4.5" fill="var(--ds-p-200)"/>' +
        figureTherapist(112, 66, 1) + figureLunge(214, 76, .92), 'Physiotherapist guiding a patient through rehabilitation');
    },
    recovery: function () {
      return wrap('<ellipse cx="160" cy="112" rx="136" ry="90" fill="var(--ds-s-50)"/>' +
        '<path d="M40 170 C90 160 110 120 150 118 C200 116 220 70 282 52" fill="none" stroke="var(--ds-p-500)" stroke-width="4" stroke-linecap="round" stroke-dasharray="2 10"/>' +
        '<circle cx="40" cy="170" r="9" fill="#fff" stroke="var(--ds-s-500)" stroke-width="3"/><circle cx="150" cy="118" r="9" fill="#fff" stroke="var(--ds-p-500)" stroke-width="3"/>' +
        '<circle cx="282" cy="52" r="12" fill="var(--ds-p-700)"/><path d="M276 52 l4 4 l8 -8" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
        figureLunge(110, 52, .7) + leaves(250, 190, .7), 'Recovery journey from assessment to goal');
    },
    calendar: function () {
      return wrap('<ellipse cx="160" cy="112" rx="120" ry="84" fill="var(--ds-p-75)"/>' +
        '<rect x="96" y="52" width="128" height="116" rx="14" fill="#fff" stroke="var(--ds-p-100)" stroke-width="2"/><rect x="96" y="52" width="128" height="28" rx="14" fill="var(--ds-p-700)"/><rect x="96" y="66" width="128" height="14" fill="var(--ds-p-700)"/>' +
        '<g fill="var(--ds-p-100)">' + [0, 1, 2, 3].map(function (r) { return [0, 1, 2, 3, 4].map(function (c) { return '<rect x="' + (108 + c * 22) + '" y="' + (90 + r * 18) + '" width="14" height="10" rx="3"/>'; }).join(''); }).join('') + '</g>' +
        '<rect x="152" y="108" width="14" height="10" rx="3" fill="#F2796B"/><circle cx="226" cy="156" r="22" fill="#fff" stroke="var(--ds-p-500)" stroke-width="3"/><path d="M226 144 v12 l8 6" stroke="var(--ds-p-700)" stroke-width="3" fill="none" stroke-linecap="round"/>', 'Calendar');
    },
    clipboard: function () {
      return wrap('<ellipse cx="160" cy="112" rx="120" ry="84" fill="var(--ds-s-50)"/>' +
        '<rect x="112" y="44" width="96" height="132" rx="12" fill="#fff" stroke="var(--ds-s-100)" stroke-width="2"/><rect x="140" y="36" width="40" height="16" rx="6" fill="var(--ds-s-600)"/>' +
        '<path d="M128 80 h64 M128 100 h64 M128 120 h44" stroke="var(--ds-s-100)" stroke-width="6" stroke-linecap="round"/>' +
        '<circle cx="196" cy="150" r="20" fill="var(--ds-p-700)"/><path d="M187 150 l6 6 l12 -12" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<path d="M60 120 c0 -14 18 -14 18 0 c0 14 -18 26 -18 26 s-18 -12 -18 -26 c0 -14 18 -14 18 0z" transform="translate(10 -40)" fill="#F2796B" opacity=".85"/>', 'Clinical record');
    },
    knee: function () {   // simple anatomical joint (femur, patella, tibia)
      return wrap('<ellipse cx="160" cy="105" rx="110" ry="86" fill="var(--ds-p-75)"/>' +
        '<path d="M140 22 C138 60 134 80 128 96 C124 108 132 118 146 116 C156 114 164 116 172 118 C188 120 196 108 190 96 C184 84 180 60 180 22z" fill="#FBF6EE" stroke="#C9B79C" stroke-width="2.5"/>' +
        '<path d="M132 130 C140 124 150 124 160 126 C172 124 182 124 190 130 C186 140 182 150 180 190 H142 C140 150 136 140 132 130z" fill="#FBF6EE" stroke="#C9B79C" stroke-width="2.5"/>' +
        '<ellipse cx="160" cy="104" rx="15" ry="18" fill="#FFF" stroke="#C9B79C" stroke-width="2.5"/>' +
        '<path d="M126 108 C140 126 180 126 194 108" fill="none" stroke="#F2796B" stroke-width="6" stroke-linecap="round" opacity=".7"/>' +
        '<path d="M116 60 C104 90 104 130 116 160 M204 60 C216 90 216 130 204 160" fill="none" stroke="var(--ds-p-500)" stroke-width="3" stroke-dasharray="3 8" stroke-linecap="round"/>', 'Knee joint');
    },
    plan: function () {
      return wrap('<ellipse cx="160" cy="112" rx="128" ry="88" fill="var(--ds-p-75)"/>' +
        '<rect x="70" y="50" width="120" height="130" rx="12" fill="#fff" stroke="var(--ds-p-100)" stroke-width="2"/>' +
        '<path d="M88 76 h60 M88 96 h84 M88 116 h72 M88 136 h80" stroke="var(--ds-p-100)" stroke-width="7" stroke-linecap="round"/>' +
        '<circle cx="88" cy="160" r="6" fill="var(--ds-p-500)"/><path d="M100 160 h50" stroke="var(--ds-p-200)" stroke-width="7" stroke-linecap="round"/>' +
        '<g transform="translate(222 92)"><circle r="34" fill="var(--ds-p-700)"/><path d="M-12 -2 l6 -14 l6 14 l14 6 l-14 6 l-6 14 l-6 -14 l-14 -6z" fill="#fff"/><circle cx="16" cy="-16" r="4" fill="var(--ds-p-100)"/></g>' +
        figureLunge(246, 150, .45), 'Treatment plan');
    }
  };
  function art(name) { return ART[name] ? ART[name]() : ''; }

  /* ---------- Helpers ---------- */
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /** Counts a number up from 0 for dashboard stats. Text-only, no layout shift. */
  function countUp(el, to, ms) {
    if (!el) return;
    var n = parseInt(to, 10);
    if (isNaN(n) || reduceMotion || n <= 0) { el.textContent = to; return; }
    var start = null; ms = ms || 700;
    function step(t) {
      if (!start) start = t;
      var p = Math.min(1, (t - start) / ms), e = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(n * e);
      if (p < 1) requestAnimationFrame(step); else el.textContent = to;
    }
    requestAnimationFrame(step);
  }

  function skeleton(rows, kind) {
    var out = '';
    for (var i = 0; i < (rows || 3); i++) {
      out += kind === 'card'
        ? '<div class="ds-skel-card"><span class="ds-skel ds-skel-av"></span><span class="ds-skel-lines"><span class="ds-skel" style="width:' + (55 + (i * 13) % 30) + '%"></span><span class="ds-skel" style="width:' + (35 + (i * 7) % 25) + '%"></span></span></div>'
        : '<span class="ds-skel" style="width:' + (60 + (i * 17) % 35) + '%"></span>';
    }
    return '<div class="ds-skel-wrap" aria-busy="true" aria-label="Loading">' + out + '</div>';
  }

  /** Empty state block: illustration or icon, a title, a short hint and an optional action that calls an existing function. */
  function empty(opts) {
    opts = opts || {};
    var visual = opts.art ? '<div class="ds-empty-art">' + art(opts.art) + '</div>' : '<div class="ds-empty-ic">' + icon(opts.icon || 'info', 26) + '</div>';
    return '<div class="ds-empty">' + visual + '<div class="ds-empty-t">' + esc(opts.title || '') + '</div>' +
      (opts.text ? '<div class="ds-empty-s">' + esc(opts.text) + '</div>' : '') +
      (opts.action ? '<button type="button" class="ds-btn ds-btn-soft" onclick="' + esc(opts.onclick || '') + '">' + esc(opts.action) + '</button>' : '') + '</div>';
  }

  /* ---------- Toasts: same showToast(message, type) contract, clearer look and an icon per type ---------- */
  var TOAST_IC = { success: 'circle-check', warning: 'triangle-alert', error: 'circle-x', info: 'info' };
  function showToast(message, type) {
    type = TOAST_IC[type] ? type : 'success';
    var container = document.getElementById('toast-container');
    if (!container) return;
    var toast = document.createElement('div');
    toast.className = 'mb-toast ds-toast ' + type;
    toast.setAttribute('role', type === 'error' || type === 'warning' ? 'alert' : 'status');
    toast.innerHTML = '<div class="mb-toast-icon">' + icon(TOAST_IC[type], 20) + '</div><div class="mb-toast-text">' + message + '</div>' +
      '<button type="button" class="ds-toast-x" aria-label="Dismiss">' + icon('x', 16) + '</button>';
    container.appendChild(toast);
    var gone = false;
    function hide() { if (gone) return; gone = true; toast.classList.remove('show'); setTimeout(function () { toast.remove(); }, 300); }
    toast.querySelector('.ds-toast-x').onclick = hide;
    requestAnimationFrame(function () { toast.classList.add('show'); });
    setTimeout(hide, type === 'error' ? 6000 : 4000);
  }
  window.showToast = showToast;

  /* ---------- Tooltips: any element with data-tip gets an accessible hover/focus/long-press hint ---------- */
  var tipEl = null;
  function showTip(target) {
    var text = target.getAttribute('data-tip'); if (!text) return;
    if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'ds-tip'; tipEl.setAttribute('role', 'tooltip'); tipEl.id = 'ds-tip'; document.body.appendChild(tipEl); }
    tipEl.textContent = text; tipEl.classList.add('on');
    target.setAttribute('aria-describedby', 'ds-tip');
    var r = target.getBoundingClientRect(), tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
    var left = Math.max(8, Math.min(window.innerWidth - tw - 8, r.left + r.width / 2 - tw / 2));
    var top = r.top - th - 8; if (top < 8) top = r.bottom + 8;
    tipEl.style.left = left + 'px'; tipEl.style.top = top + 'px';
  }
  function hideTip() { if (tipEl) tipEl.classList.remove('on'); }
  document.addEventListener('mouseover', function (e) { var t = e.target.closest && e.target.closest('[data-tip]'); if (t) showTip(t); });
  document.addEventListener('mouseout', function (e) { var t = e.target.closest && e.target.closest('[data-tip]'); if (t) hideTip(); });
  document.addEventListener('focusin', function (e) { var t = e.target.closest && e.target.closest('[data-tip]'); if (t) showTip(t); else hideTip(); });
  document.addEventListener('focusout', hideTip);
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('.ds-info[data-tip]');
    if (t) { e.preventDefault(); showTip(t); setTimeout(hideTip, 3500); }
  });
  window.addEventListener('scroll', hideTip, { passive: true });

  /** Fills every [data-ds-icon] and [data-ds-art] placeholder in the page. */
  function hydrate(root) {
    (root || document).querySelectorAll('[data-ds-icon]').forEach(function (el) {
      if (el.dataset.dsDone) return; el.dataset.dsDone = '1';
      el.innerHTML = icon(el.getAttribute('data-ds-icon'), +el.getAttribute('data-size') || 20);
    });
    (root || document).querySelectorAll('[data-ds-art]').forEach(function (el) {
      if (el.dataset.dsDone) return; el.dataset.dsDone = '1';
      el.innerHTML = art(el.getAttribute('data-ds-art'));
    });
  }

  window.DS = { icon: icon, art: art, esc: esc, countUp: countUp, skeleton: skeleton, empty: empty, hydrate: hydrate, reduceMotion: reduceMotion, toast: showToast };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { hydrate(); }); else hydrate();
})();
