/* Dr. Sakhi design kit: icons, illustrations and small shared UI helpers.
   Icons: Lucide (ISC licence, https://lucide.dev, see LICENSES-ui.md). Illustrations: made for Dr. Sakhi, no third-party assets.
   This file adds visuals only. It does not call the API and does not change any feature. */
(function () {
  'use strict';
  var ICONS = {"house":"<svg class=\"lucide lucide-house\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8\"/> <path d=\"M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z\"/>","user-plus":"<svg class=\"lucide lucide-user-plus\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\"/> <circle cx=\"9\" cy=\"7\" r=\"4\"/> <line x1=\"19\" x2=\"19\" y1=\"8\" y2=\"14\"/> <line x1=\"22\" x2=\"16\" y1=\"11\" y2=\"11\"/>","clipboard-list":"<svg class=\"lucide lucide-clipboard-list\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <rect width=\"8\" height=\"4\" x=\"8\" y=\"2\" rx=\"1\" ry=\"1\"/> <path d=\"M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2\"/> <path d=\"M12 11h4\"/> <path d=\"M12 16h4\"/> <path d=\"M8 11h.01\"/> <path d=\"M8 16h.01\"/>","clipboard-check":"<svg class=\"lucide lucide-clipboard-check\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <rect width=\"8\" height=\"4\" x=\"8\" y=\"2\" rx=\"1\" ry=\"1\"/> <path d=\"M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2\"/> <path d=\"m9 14 2 2 4-4\"/>","file-text":"<svg class=\"lucide lucide-file-text\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z\"/> <path d=\"M14 2v4a2 2 0 0 0 2 2h4\"/> <path d=\"M10 9H8\"/> <path d=\"M16 13H8\"/> <path d=\"M16 17H8\"/>","ellipsis":"<svg class=\"lucide lucide-ellipsis\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <circle cx=\"12\" cy=\"12\" r=\"1\"/> <circle cx=\"19\" cy=\"12\" r=\"1\"/> <circle cx=\"5\" cy=\"12\" r=\"1\"/>","shield-check":"<svg class=\"lucide lucide-shield-check\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\"/> <path d=\"m9 12 2 2 4-4\"/>","building-2":"<svg class=\"lucide lucide-building-2\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z\"/> <path d=\"M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2\"/> <path d=\"M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2\"/> <path d=\"M10 6h4\"/> <path d=\"M10 10h4\"/> <path d=\"M10 14h4\"/> <path d=\"M10 18h4\"/>","users":"<svg class=\"lucide lucide-users\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\"/> <circle cx=\"9\" cy=\"7\" r=\"4\"/> <path d=\"M22 21v-2a4 4 0 0 0-3-3.87\"/> <path d=\"M16 3.13a4 4 0 0 1 0 7.75\"/>","monitor-smartphone":"<svg class=\"lucide lucide-monitor-smartphone\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M18 8V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h8\"/> <path d=\"M10 19v-3.96 3.15\"/> <path d=\"M7 19h5\"/> <rect width=\"6\" height=\"10\" x=\"16\" y=\"12\" rx=\"2\"/>","log-out":"<svg class=\"lucide lucide-log-out\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4\"/> <polyline points=\"16 17 21 12 16 7\"/> <line x1=\"21\" x2=\"9\" y1=\"12\" y2=\"12\"/>","circle-help":"<svg class=\"lucide lucide-circle-help\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <circle cx=\"12\" cy=\"12\" r=\"10\"/> <path d=\"M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3\"/> <path d=\"M12 17h.01\"/>","calendar":"<svg class=\"lucide lucide-calendar\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M8 2v4\"/> <path d=\"M16 2v4\"/> <rect width=\"18\" height=\"18\" x=\"3\" y=\"4\" rx=\"2\"/> <path d=\"M3 10h18\"/>","calendar-days":"<svg class=\"lucide lucide-calendar-days\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M8 2v4\"/> <path d=\"M16 2v4\"/> <rect width=\"18\" height=\"18\" x=\"3\" y=\"4\" rx=\"2\"/> <path d=\"M3 10h18\"/> <path d=\"M8 14h.01\"/> <path d=\"M12 14h.01\"/> <path d=\"M16 14h.01\"/> <path d=\"M8 18h.01\"/> <path d=\"M12 18h.01\"/> <path d=\"M16 18h.01\"/>","calendar-clock":"<svg class=\"lucide lucide-calendar-clock\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5\"/> <path d=\"M16 2v4\"/> <path d=\"M8 2v4\"/> <path d=\"M3 10h5\"/> <path d=\"M17.5 17.5 16 16.3V14\"/> <circle cx=\"16\" cy=\"16\" r=\"6\"/>","activity":"<svg class=\"lucide lucide-activity\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2\"/>","heart-pulse":"<svg class=\"lucide lucide-heart-pulse\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z\"/> <path d=\"M3.22 12H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27\"/>","stethoscope":"<svg class=\"lucide lucide-stethoscope\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M11 2v2\"/> <path d=\"M5 2v2\"/> <path d=\"M5 3H4a2 2 0 0 0-2 2v4a6 6 0 0 0 12 0V5a2 2 0 0 0-2-2h-1\"/> <path d=\"M8 15a6 6 0 0 0 12 0v-3\"/> <circle cx=\"20\" cy=\"10\" r=\"2\"/>","sparkles":"<svg class=\"lucide lucide-sparkles\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z\"/> <path d=\"M20 3v4\"/> <path d=\"M22 5h-4\"/> <path d=\"M4 17v2\"/> <path d=\"M5 18H3\"/>","bot":"<svg class=\"lucide lucide-bot\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M12 8V4H8\"/> <rect width=\"16\" height=\"12\" x=\"4\" y=\"8\" rx=\"2\"/> <path d=\"M2 14h2\"/> <path d=\"M20 14h2\"/> <path d=\"M15 13v2\"/> <path d=\"M9 13v2\"/>","message-square-text":"<svg class=\"lucide lucide-message-square-text\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z\"/> <path d=\"M13 8H7\"/> <path d=\"M17 12H7\"/>","file-down":"<svg class=\"lucide lucide-file-down\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z\"/> <path d=\"M14 2v4a2 2 0 0 0 2 2h4\"/> <path d=\"M12 18v-6\"/> <path d=\"m9 15 3 3 3-3\"/>","trash-2":"<svg class=\"lucide lucide-trash-2\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M3 6h18\"/> <path d=\"M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6\"/> <path d=\"M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2\"/> <line x1=\"10\" x2=\"10\" y1=\"11\" y2=\"17\"/> <line x1=\"14\" x2=\"14\" y1=\"11\" y2=\"17\"/>","search":"<svg class=\"lucide lucide-search\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <circle cx=\"11\" cy=\"11\" r=\"8\"/> <path d=\"m21 21-4.3-4.3\"/>","chevron-right":"<svg class=\"lucide lucide-chevron-right\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"m9 18 6-6-6-6\"/>","chevron-left":"<svg class=\"lucide lucide-chevron-left\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"m15 18-6-6 6-6\"/>","x":"<svg class=\"lucide lucide-x\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M18 6 6 18\"/> <path d=\"m6 6 12 12\"/>","check":"<svg class=\"lucide lucide-check\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M20 6 9 17l-5-5\"/>","circle-check":"<svg class=\"lucide lucide-circle-check\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <circle cx=\"12\" cy=\"12\" r=\"10\"/> <path d=\"m9 12 2 2 4-4\"/>","triangle-alert":"<svg class=\"lucide lucide-triangle-alert\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3\"/> <path d=\"M12 9v4\"/> <path d=\"M12 17h.01\"/>","info":"<svg class=\"lucide lucide-info\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <circle cx=\"12\" cy=\"12\" r=\"10\"/> <path d=\"M12 16v-4\"/> <path d=\"M12 8h.01\"/>","circle-x":"<svg class=\"lucide lucide-circle-x\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <circle cx=\"12\" cy=\"12\" r=\"10\"/> <path d=\"m15 9-6 6\"/> <path d=\"m9 9 6 6\"/>","mic":"<svg class=\"lucide lucide-mic\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z\"/> <path d=\"M19 10v2a7 7 0 0 1-14 0v-2\"/> <line x1=\"12\" x2=\"12\" y1=\"19\" y2=\"22\"/>","pencil":"<svg class=\"lucide lucide-pencil\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z\"/> <path d=\"m15 5 4 4\"/>","circle-play":"<svg class=\"lucide lucide-circle-play\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <circle cx=\"12\" cy=\"12\" r=\"10\"/> <polygon points=\"10 8 16 12 10 16 10 8\"/>","route":"<svg class=\"lucide lucide-route\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <circle cx=\"6\" cy=\"19\" r=\"3\"/> <path d=\"M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15\"/> <circle cx=\"18\" cy=\"5\" r=\"3\"/>","dumbbell":"<svg class=\"lucide lucide-dumbbell\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M14.4 14.4 9.6 9.6\"/> <path d=\"M18.657 21.485a2 2 0 1 1-2.829-2.828l-1.767 1.768a2 2 0 1 1-2.829-2.829l6.364-6.364a2 2 0 1 1 2.829 2.829l-1.768 1.767a2 2 0 1 1 2.828 2.829z\"/> <path d=\"m21.5 21.5-1.4-1.4\"/> <path d=\"M3.9 3.9 2.5 2.5\"/> <path d=\"M6.404 12.768a2 2 0 1 1-2.829-2.829l1.768-1.767a2 2 0 1 1-2.828-2.829l2.828-2.828a2 2 0 1 1 2.829 2.828l1.767-1.768a2 2 0 1 1 2.829 2.829z\"/>","bone":"<svg class=\"lucide lucide-bone\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M17 10c.7-.7 1.69 0 2.5 0a2.5 2.5 0 1 0 0-5 .5.5 0 0 1-.5-.5 2.5 2.5 0 1 0-5 0c0 .81.7 1.8 0 2.5l-7 7c-.7.7-1.69 0-2.5 0a2.5 2.5 0 0 0 0 5c.28 0 .5.22.5.5a2.5 2.5 0 1 0 5 0c0-.81-.7-1.8 0-2.5Z\"/>","clock":"<svg class=\"lucide lucide-clock\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <circle cx=\"12\" cy=\"12\" r=\"10\"/> <polyline points=\"12 6 12 12 16 14\"/>","user":"<svg class=\"lucide lucide-user\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2\"/> <circle cx=\"12\" cy=\"7\" r=\"4\"/>","phone":"<svg class=\"lucide lucide-phone\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z\"/>","map-pin":"<svg class=\"lucide lucide-map-pin\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0\"/> <circle cx=\"12\" cy=\"10\" r=\"3\"/>","refresh-cw":"<svg class=\"lucide lucide-refresh-cw\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8\"/> <path d=\"M21 3v5h-5\"/> <path d=\"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16\"/> <path d=\"M8 16H3v5\"/>","compass":"<svg class=\"lucide lucide-compass\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z\"/> <circle cx=\"12\" cy=\"12\" r=\"10\"/>","lightbulb":"<svg class=\"lucide lucide-lightbulb\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5\"/> <path d=\"M9 18h6\"/> <path d=\"M10 22h4\"/>","book-open":"<svg class=\"lucide lucide-book-open\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M12 7v14\"/> <path d=\"M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z\"/>","rotate-ccw":"<svg class=\"lucide lucide-rotate-ccw\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\"/> <path d=\"M3 3v5h5\"/>","layout-dashboard":"<svg class=\"lucide lucide-layout-dashboard\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <rect width=\"7\" height=\"9\" x=\"3\" y=\"3\" rx=\"1\"/> <rect width=\"7\" height=\"5\" x=\"14\" y=\"3\" rx=\"1\"/> <rect width=\"7\" height=\"9\" x=\"14\" y=\"12\" rx=\"1\"/> <rect width=\"7\" height=\"5\" x=\"3\" y=\"16\" rx=\"1\"/>","footprints":"<svg class=\"lucide lucide-footprints\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z\"/> <path d=\"M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z\"/> <path d=\"M16 17h4\"/> <path d=\"M4 13h4\"/>","hand-heart":"<svg class=\"lucide lucide-hand-heart\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M11 14h2a2 2 0 1 0 0-4h-3c-.6 0-1.1.2-1.4.6L3 16\"/> <path d=\"m7 20 1.6-1.4c.3-.4.8-.6 1.4-.6h4c1.1 0 2.1-.4 2.8-1.2l4.6-4.4a2 2 0 0 0-2.75-2.91l-4.2 3.9\"/> <path d=\"m2 15 6 6\"/> <path d=\"M19.5 8.5c.7-.7 1.5-1.6 1.5-2.7A2.73 2.73 0 0 0 16 4a2.78 2.78 0 0 0-5 1.8c0 1.2.8 2 1.5 2.8L16 12Z\"/>","trending-up":"<svg class=\"lucide lucide-trending-up\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <polyline points=\"22 7 13.5 15.5 8.5 10.5 2 17\"/> <polyline points=\"16 7 22 7 22 13\"/>","list-checks":"<svg class=\"lucide lucide-list-checks\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"m3 17 2 2 4-4\"/> <path d=\"m3 7 2 2 4-4\"/> <path d=\"M13 6h8\"/> <path d=\"M13 12h8\"/> <path d=\"M13 18h8\"/>","notebook-pen":"<svg class=\"lucide lucide-notebook-pen\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4\"/> <path d=\"M2 6h4\"/> <path d=\"M2 10h4\"/> <path d=\"M2 14h4\"/> <path d=\"M2 18h4\"/> <path d=\"M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z\"/>","clipboard-pen-line":"<svg class=\"lucide lucide-clipboard-pen-line\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <rect width=\"8\" height=\"4\" x=\"8\" y=\"2\" rx=\"1\"/> <path d=\"M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-.5\"/> <path d=\"M16 4h2a2 2 0 0 1 1.73 1\"/> <path d=\"M8 18h1\"/> <path d=\"M21.378 12.626a1 1 0 0 0-3.004-3.004l-4.01 4.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z\"/>"};

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** <svg> markup for a Lucide icon. */
  function icon(name, size, cls) {
    var body = ICONS[name] || ICONS['info'];
    size = size || 20;
    return '<svg class="ds-ic' + (cls ? ' ' + cls : '') + '" width="' + size + '" height="' + size +
      '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + body + '</svg>';
  }

  /* ---------- Illustrations (flat, calm, clinical; drawn for Dr. Sakhi) ---------- */
  var SKIN = '#E9B994', HAIR = '#22343C', SHIRT = '#0B7A70', PANTS = '#1F3A4D';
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
      '<path d="M-16 0 h32 l4 58 h-40z" fill="#FFFFFF" stroke="#CFE3E0" stroke-width="2" stroke-linejoin="round"/>' +
      '<path d="M-6 0 l6 14 l6 -14" fill="none" stroke="#3B8EDB" stroke-width="3" stroke-linejoin="round"/>' +
      '<path d="M-10 4 c-6 10 -4 18 2 22 c6 4 6 10 6 14" fill="none" stroke="#2A73C0" stroke-width="2.5" stroke-linecap="round"/><circle cx="-2" cy="42" r="3.5" fill="#2A73C0"/>' +
      limb('M14 6 L24 28 L10 38', '#FFFFFF', 10) +
      '<rect x="-14" y="24" width="22" height="28" rx="3" fill="#D5F2ED" stroke="#0B7A70" stroke-width="2"/><path d="M-9 32 h12 M-9 38 h12 M-9 44 h8" stroke="#0B7A70" stroke-width="2" stroke-linecap="round"/>' +
      '<circle cx="9" cy="38" r="5" fill="' + SKIN + '"/>' +
      '<rect x="-4" y="-12" width="8" height="10" rx="3" fill="' + SKIN + '"/>' +
      '<circle cx="0" cy="-22" r="13" fill="' + SKIN + '"/><path d="M-13 -22 c0 -12 8 -15 14 -15 c8 0 13 5 12 14 c-3 -5 -9 -8 -16 -6 c-4 1 -7 3 -10 7z" fill="' + HAIR + '"/>' +
      '</g>';
  }
  function leaves(x, y, s) {
    return '<g transform="translate(' + x + ' ' + y + ') scale(' + (s || 1) + ')">' +
      '<path d="M0 0 C-2 -20 -2 -40 4 -62" stroke="#0B7A70" stroke-width="2.5" fill="none" stroke-linecap="round"/>' +
      '<path d="M2 -30 C-14 -34 -22 -46 -20 -58 C-8 -54 0 -44 2 -30z" fill="#3FBFAE"/>' +
      '<path d="M3 -44 C16 -48 24 -60 22 -72 C10 -68 3 -58 3 -44z" fill="#17A595"/>' +
      '<path d="M1 -14 C14 -16 22 -26 22 -36 C10 -34 2 -26 1 -14z" fill="#AEE4DB"/>' +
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
      return wrap('<ellipse cx="170" cy="112" rx="132" ry="90" fill="#EAF7F4"/><circle cx="262" cy="46" r="26" fill="#D8EAFA"/>' +
        pulse(96, '#F2796B', .55) + '<rect x="96" y="186" width="160" height="9" rx="4.5" fill="#AEE4DB"/>' +
        figureReach(176, 66, 1) + leaves(270, 186, .9) +
        '<g transform="translate(64 150)"><rect x="-4" y="12" width="40" height="8" rx="4" fill="#1F3A4D"/><rect x="-12" y="4" width="10" height="24" rx="4" fill="#3B8EDB"/><rect x="34" y="4" width="10" height="24" rx="4" fill="#3B8EDB"/></g>', 'Patient doing a guided stretch');
    },
    welcome: function () {
      return wrap('<ellipse cx="160" cy="112" rx="140" ry="92" fill="#EAF7F4"/><circle cx="56" cy="50" r="20" fill="#FFE9E4"/><circle cx="276" cy="58" r="14" fill="#D8EAFA"/>' +
        pulse(102, '#17A595', .35) + '<rect x="40" y="186" width="240" height="9" rx="4.5" fill="#AEE4DB"/>' +
        figureTherapist(112, 66, 1) + figureLunge(214, 76, .92), 'Physiotherapist guiding a patient through rehabilitation');
    },
    recovery: function () {
      return wrap('<ellipse cx="160" cy="112" rx="136" ry="90" fill="#EEF6FD"/>' +
        '<path d="M40 170 C90 160 110 120 150 118 C200 116 220 70 282 52" fill="none" stroke="#17A595" stroke-width="4" stroke-linecap="round" stroke-dasharray="2 10"/>' +
        '<circle cx="40" cy="170" r="9" fill="#fff" stroke="#3B8EDB" stroke-width="3"/><circle cx="150" cy="118" r="9" fill="#fff" stroke="#17A595" stroke-width="3"/>' +
        '<circle cx="282" cy="52" r="12" fill="#0B7A70"/><path d="M276 52 l4 4 l8 -8" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
        figureLunge(110, 52, .7) + leaves(250, 190, .7), 'Recovery journey from assessment to goal');
    },
    calendar: function () {
      return wrap('<ellipse cx="160" cy="112" rx="120" ry="84" fill="#EAF7F4"/>' +
        '<rect x="96" y="52" width="128" height="116" rx="14" fill="#fff" stroke="#D5F2ED" stroke-width="2"/><rect x="96" y="52" width="128" height="28" rx="14" fill="#0B7A70"/><rect x="96" y="66" width="128" height="14" fill="#0B7A70"/>' +
        '<g fill="#D5F2ED">' + [0, 1, 2, 3].map(function (r) { return [0, 1, 2, 3, 4].map(function (c) { return '<rect x="' + (108 + c * 22) + '" y="' + (90 + r * 18) + '" width="14" height="10" rx="3"/>'; }).join(''); }).join('') + '</g>' +
        '<rect x="152" y="108" width="14" height="10" rx="3" fill="#F2796B"/><circle cx="226" cy="156" r="22" fill="#fff" stroke="#17A595" stroke-width="3"/><path d="M226 144 v12 l8 6" stroke="#0B7A70" stroke-width="3" fill="none" stroke-linecap="round"/>', 'Calendar');
    },
    clipboard: function () {
      return wrap('<ellipse cx="160" cy="112" rx="120" ry="84" fill="#EEF6FD"/>' +
        '<rect x="112" y="44" width="96" height="132" rx="12" fill="#fff" stroke="#D8EAFA" stroke-width="2"/><rect x="140" y="36" width="40" height="16" rx="6" fill="#2A73C0"/>' +
        '<path d="M128 80 h64 M128 100 h64 M128 120 h44" stroke="#D8EAFA" stroke-width="6" stroke-linecap="round"/>' +
        '<circle cx="196" cy="150" r="20" fill="#0B7A70"/><path d="M187 150 l6 6 l12 -12" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<path d="M60 120 c0 -14 18 -14 18 0 c0 14 -18 26 -18 26 s-18 -12 -18 -26 c0 -14 18 -14 18 0z" transform="translate(10 -40)" fill="#F2796B" opacity=".85"/>', 'Clinical record');
    },
    knee: function () {   // simple anatomical joint (femur, patella, tibia)
      return wrap('<ellipse cx="160" cy="105" rx="110" ry="86" fill="#EAF7F4"/>' +
        '<path d="M140 22 C138 60 134 80 128 96 C124 108 132 118 146 116 C156 114 164 116 172 118 C188 120 196 108 190 96 C184 84 180 60 180 22z" fill="#FBF6EE" stroke="#C9B79C" stroke-width="2.5"/>' +
        '<path d="M132 130 C140 124 150 124 160 126 C172 124 182 124 190 130 C186 140 182 150 180 190 H142 C140 150 136 140 132 130z" fill="#FBF6EE" stroke="#C9B79C" stroke-width="2.5"/>' +
        '<ellipse cx="160" cy="104" rx="15" ry="18" fill="#FFF" stroke="#C9B79C" stroke-width="2.5"/>' +
        '<path d="M126 108 C140 126 180 126 194 108" fill="none" stroke="#F2796B" stroke-width="6" stroke-linecap="round" opacity=".7"/>' +
        '<path d="M116 60 C104 90 104 130 116 160 M204 60 C216 90 216 130 204 160" fill="none" stroke="#17A595" stroke-width="3" stroke-dasharray="3 8" stroke-linecap="round"/>', 'Knee joint');
    },
    plan: function () {
      return wrap('<ellipse cx="160" cy="112" rx="128" ry="88" fill="#EAF7F4"/>' +
        '<rect x="70" y="50" width="120" height="130" rx="12" fill="#fff" stroke="#D5F2ED" stroke-width="2"/>' +
        '<path d="M88 76 h60 M88 96 h84 M88 116 h72 M88 136 h80" stroke="#D5F2ED" stroke-width="7" stroke-linecap="round"/>' +
        '<circle cx="88" cy="160" r="6" fill="#17A595"/><path d="M100 160 h50" stroke="#AEE4DB" stroke-width="7" stroke-linecap="round"/>' +
        '<g transform="translate(222 92)"><circle r="34" fill="#0B7A70"/><path d="M-12 -2 l6 -14 l6 14 l14 6 l-14 6 l-6 14 l-6 -14 l-14 -6z" fill="#fff"/><circle cx="16" cy="-16" r="4" fill="#D5F2ED"/></g>' +
        figureLunge(246, 150, .45), 'AI treatment plan');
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
