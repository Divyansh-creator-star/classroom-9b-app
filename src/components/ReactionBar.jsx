import React, { useEffect, useMemo, useRef, useState } from "react";

const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "🙏", "👏"];

const SKIN_TONE_MODIFIERS = [
  { id: "default", label: "Default", tone: "" },
  { id: "light", label: "Light", tone: "🏻" },
  { id: "medium-light", label: "Medium-Light", tone: "🏼" },
  { id: "medium", label: "Medium", tone: "🏽" },
  { id: "medium-dark", label: "Medium-Dark", tone: "🏾" },
  { id: "dark", label: "Dark", tone: "🏿" },
];

const SKIN_TONE_BASE_EMOJIS = new Set([
  "👋", "🤚", "🖐️", "✋", "🖖", "👌", "🤌", "🤏", "✌️", "🤞",
  "🤟", "🤘", "🤙", "👈", "👉", "👆", "🖕", "👇", "☝️", "👍",
  "👎", "✊", "👊", "🤛", "🤜", "👏", "🙌", "🫶", "👐", "🤲",
  "🤝", "🙏", "✍️", "💪", "🦵", "🦶", "👂", "🦻", "👃", "🧠",
  "🦷", "🦴", "👁️", "👅", "👄", "👶", "🧒", "👦", "👧", "🧑",
  "👱", "👨", "👩", "🧓", "👴", "👵", "🙍", "🙎", "🙅", "🙆",
  "💁", "🙋", "🧏", "🙇", "🤦", "🤷", "👮", "🕵️", "💂", "🥷",
  "👷", "🫅", "🤴", "👸", "👳", "👲", "🧕", "🤵", "👰", "🤰",
  "🤱", "👼", "🎅", "🤶", "🦸", "🦹", "🧙", "🧚", "🧛", "🧜",
  "🧝", "🧞", "🧟", "💆", "💇", "🚶", "🏃", "💃", "🕺", "🕴️",
  "🧖", "🧗", "🧘",
]);

// ISO 3166-1 alpha-2 country/territory codes converted into regional indicator flags
const COUNTRY_CODES = [
  "AC", "AD", "AE", "AF", "AG", "AI", "AL", "AM", "AO", "AQ", "AR", "AS", "AT", "AU", "AW", "AX", "AZ",
  "BA", "BB", "BD", "BE", "BF", "BG", "BH", "BI", "BJ", "BL", "BM", "BN", "BO", "BQ", "BR", "BS", "BT", "BV", "BW", "BY", "BZ",
  "CA", "CC", "CD", "CF", "CG", "CH", "CI", "CK", "CL", "CM", "CN", "CO", "CP", "CR", "CU", "CV", "CW", "CX", "CY", "CZ",
  "DE", "DG", "DJ", "DK", "DM", "DO", "DZ",
  "EA", "EC", "EE", "EG", "EH", "ER", "ES", "ET", "EU",
  "FI", "FJ", "FK", "FM", "FO", "FR",
  "GA", "GB", "GD", "GE", "GF", "GG", "GH", "GI", "GL", "GM", "GN", "GP", "GQ", "GR", "GS", "GT", "GU", "GW", "GY",
  "HK", "HM", "HN", "HR", "HT", "HU",
  "IC", "ID", "IE", "IL", "IM", "IN", "IO", "IQ", "IR", "IS", "IT",
  "JE", "JM", "JO", "JP",
  "KE", "KG", "KH", "KI", "KM", "KN", "KP", "KR", "KW", "KY", "KZ",
  "LA", "LB", "LC", "LI", "LK", "LR", "LS", "LT", "LU", "LV", "LY",
  "MA", "MC", "MD", "ME", "MF", "MG", "MH", "MK", "ML", "MM", "MN", "MO", "MP", "MQ", "MR", "MS", "MT", "MU", "MV", "MW", "MX", "MY", "MZ",
  "NA", "NC", "NE", "NF", "NG", "NI", "NL", "NO", "NP", "NR", "NU", "NZ",
  "OM",
  "PA", "PE", "PF", "PG", "PH", "PK", "PL", "PM", "PN", "PR", "PS", "PT", "PW", "PY",
  "QA",
  "RE", "RO", "RS", "RU", "RW",
  "SA", "SB", "SC", "SD", "SE", "SG", "SH", "SI", "SJ", "SK", "SL", "SM", "SN", "SO", "SR", "SS", "ST", "SV", "SX", "SY", "SZ",
  "TA", "TC", "TD", "TF", "TG", "TH", "TJ", "TK", "TL", "TM", "TN", "TO", "TR", "TT", "TV", "TW", "TZ",
  "UA", "UG", "UM", "UN", "US", "UY", "UZ",
  "VA", "VC", "VE", "VG", "VI", "VN", "VU",
  "WF", "WS",
  "XK",
  "YE", "YT",
  "ZA", "ZM", "ZW",
];

function codeToFlagEmoji(code) {
  const upper = String(code || "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return "";
  const base = 0x1f1e6 - 65;
  return String.fromCodePoint(
    base + upper.charCodeAt(0),
    base + upper.charCodeAt(1),
  );
}

const SPECIAL_FLAGS = [
  "🏁", "🚩", "🎌", "🏴", "🏳️", "🏳️‍🌈", "🏳️‍⚧️", "🏴‍☠️",
];

const ALL_FLAG_EMOJIS = [
  ...SPECIAL_FLAGS,
  ...COUNTRY_CODES.map(codeToFlagEmoji).filter(Boolean),
];

const BASE_EMOJI_GROUPS = [
  {
    title: "Smileys & Emotion",
    emojis: [
      "😀", "😃", "😄", "😁", "😆", "😅", "🤣", "😂", "🙂", "🙃",
      "🫠", "😉", "😊", "😇", "🥰", "😍", "🤩", "😘", "😗", "☺",
      "😚", "😙", "🥲", "😋", "😛", "😜", "🤪", "😝", "🤑", "🤗",
      "🤭", "🫢", "🫣", "🤫", "🤔", "🫡", "🤐", "🤨", "😐", "😑",
      "😶", "🫥", "😏", "😒", "🙄", "😬", "😮‍💨", "🤥", "😌", "😔",
      "😪", "🤤", "😴", "😷", "🤒", "🤕", "🤢", "🤮", "🤧", "🥵",
      "🥶", "🥴", "😵", "😵‍💫", "🤯", "🤠", "🥳", "🥸", "😎", "🤓",
      "🧐", "😕", "🫤", "😟", "🙁", "☹️", "😮", "😯", "😲", "😳",
      "🥺", "🥹", "😦", "😧", "😨", "😰", "😥", "😢", "😭", "😱",
      "😖", "😣", "😞", "😓", "😩", "😫", "🥱", "😤", "😡", "😠",
      "🤬", "😈", "👿", "💀", "☠️", "💩", "🤡", "👹", "👺", "👻",
      "👽", "👾", "🤖", "🎃", "😺", "😸", "😹", "😻", "😼", "😽",
      "🙀", "😿", "😾",
    ],
  },
  {
    title: "Gestures, Hands & People",
    emojis: [
      "👋", "🤚", "🖐️", "✋", "🖖", "👌", "🤌", "🤏", "✌️", "🤞",
      "🤟", "🤘", "🤙", "👈", "👉", "👆", "🖕", "👇", "☝️", "👍",
      "👎", "✊", "👊", "🤛", "🤜", "👏", "🙌", "🫶", "👐", "🤲",
      "🤝", "🙏", "✍️", "💪", "🦵", "🦶", "👂", "🦻", "👃", "🧠",
      "🫀", "🫁", "🦷", "🦴", "👀", "👁️", "👅", "👄", "👶", "🧒",
      "👦", "👧", "🧑", "👱", "👨", "👩", "🧓", "👴", "👵", "🙍",
      "🙎", "🙅", "🙆", "💁", "🙋", "🧏", "🙇", "🤦", "🤷", "👮",
      "🕵️", "💂", "🥷", "👷", "🫅", "🤴", "👸", "👳", "👲", "🧕",
      "🤵", "👰", "🤰", "🤱", "👼", "🎅", "🤶", "🦸", "🦹", "🧙",
      "🧚", "🧛", "🧜", "🧝", "🧞", "🧟", "💆", "💇", "🚶", "🏃",
      "💃", "🕺", "🕴️", "🧖", "🧗", "🧘", "🧑‍🎓", "👨‍🎓", "👩‍🎓",
      "🧑‍🏫", "👨‍🏫", "👩‍🏫", "🧑‍🔬", "👨‍🔬", "👩‍🔬", "🧑‍💻", "👨‍💻", "👩‍💻",
    ],
  },
  {
    title: "Hearts & Reactions",
    emojis: [
      "💌", "💘", "💝", "💖", "💗", "💓", "💞", "💕", "💟", "❣️",
      "💔", "❤️‍🔥", "❤️‍🩹", "❤️", "🩷", "🧡", "💛", "💚", "💙", "🩵",
      "💜", "🤎", "🖤", "🩶", "🤍", "💋", "💯", "💢", "💥", "💫",
      "💦", "💨", "🕳️", "💬", "👁️‍🗨️", "🗨️", "🗯️", "💭", "💤",
    ],
  },
  {
    title: "School, Study & Office",
    emojis: [
      "📚", "📖", "📗", "📘", "📙", "📕", "📓", "📔", "📒", "📃",
      "📜", "📄", "📰", "🗞️", "📑", "🔖", "🏷️", "💰", "🪙", "💳",
      "🧾", "✉️", "📧", "📨", "📩", "📤", "📥", "📦", "📫", "📪",
      "📬", "📭", "📮", "🗳️", "✏️", "✒️", "🖋️", "🖊️", "🖍️", "📝",
      "💼", "📁", "📂", "🗂️", "📅", "📆", "🗒️", "🗓️", "📇", "📈",
      "📉", "📊", "📋", "📌", "📍", "📎", "🖇️", "📏", "📐", "✂️",
      "🗑️", "🔒", "🔓", "🔏", "🔐", "🔑", "🗝️", "🔨", "🪓", "⛏️",
      "⚙️", "🧲", "🔬", "🔭", "📡", "💉", "💊", "🩹", "🩺", "🎓",
      "🏫", "🏛️", "🧮", "🧪", "🧫", "🧬", "🖥️", "💻", "⌨️", "🖱️",
      "🖨️", "💾", "💿", "📀", "📱", "☎️", "📞", "🔋", "🔌", "🔦",
      "🕯️", "🧯", "🛢️", "🧭", "🧱",
    ],
  },
  {
    title: "Nature, Animals & Weather",
    emojis: [
      "🐶", "🐱", "🐭", "🐹", "🐰", "🦊", "🐻", "🐼", "🐨", "🐯",
      "🦁", "🐮", "🐷", "🐸", "🐵", "🙈", "🙉", "🙊", "🐔", "🐧",
      "🐦", "🐤", "🐣", "🐥", "🦆", "🦅", "🦉", "🦇", "🐺", "🐗",
      "🐴", "🦄", "🐝", "🪱", "🐛", "🦋", "🐌", "🐞", "🐜", "🪲",
      "🐢", "🐍", "🦎", "🦖", "🦕", "🐙", "🦑", "🦐", "🦞", "🦀",
      "🐡", "🐠", "🐟", "🐬", "🐳", "🐋", "🦈", "🐊", "🐅", "🐆",
      "🦓", "🦍", "🦧", "🐘", "🦛", "🦏", "🐪", "🐫", "🦒", "🦘",
      "🦬", "🐃", "🐂", "🐄", "🐎", "🐖", "🐏", "🐑", "🦙", "🐐",
      "🦌", "🐕", "🐩", "🦮", "🐈", "🐓", "🦃", "🦚", "🦜", "🦢",
      "🦩", "🕊️", "🐇", "🦝", "🦨", "🦡", "🦫", "🦦", "🦥", "🐁",
      "🐀", "🐿️", "🦔", "🌵", "🎄", "🌲", "🌳", "🌴", "🌱", "🌿",
      "☘️", "🍀", "🎍", "🎋", "🍃", "🍂", "🍁", "🍄", "🐚", "🪨",
      "☀️", "🌤️", "⛅", "🌥️", "☁️", "🌦️", "🌧️", "⛈️", "🌩️", "🌨️",
      "❄️", "☃️", "⛄", "🌬️", "💨", "🌪️", "🌫️", "🌈", "☂️", "☔",
      "⚡", "⭐", "🌟", "✨", "🔥", "💧", "🌊", "🌙", "🌛", "🌜",
      "🌚", "🌝", "🌞", "🪐", "🌍", "🌎", "🌏", "🌸", "💮", "🏵️",
      "🌹", "🥀", "🌺", "🌻", "🌼", "🌷", "🪻", "🪷",
    ],
  },
  {
    title: "Food, Drink, Sports & Travel",
    emojis: [
      "🍎", "🍏", "🍐", "🍊", "🍋", "🍌", "🍉", "🍇", "🍓", "🫐",
      "🍈", "🍒", "🍑", "🥭", "🍍", "🥥", "🥝", "🍅", "🥑", "🥦",
      "🥕", "🌽", "🌶️", "🫑", "🥒", "🥬", "🧄", "🧅", "🥔", "🍠",
      "🥐", "🥯", "🍞", "🥖", "🥨", "🧀", "🥚", "🍳", "🧈", "🥞",
      "🧇", "🥓", "🥩", "🍗", "🍖", "🦴", "🌭", "🍔", "🍟", "🍕",
      "🫓", "🥪", "🥙", "🧆", "🌮", "🌯", "🫔", "🥗", "🥘", "🫕",
      "🍝", "🍜", "🍲", "🍛", "🍣", "🍱", "🥟", "🦪", "🍤", "🍙",
      "🍚", "🍘", "🍥", "🥠", "🍢", "🍡", "🍧", "🍨", "🍦", "🥧",
      "🧁", "🍰", "🎂", "🍮", "🍭", "🍬", "🍫", "🍿", "🍩", "🍪",
      "🌰", "🥜", "🍯", "🥛", "🍼", "🫖", "☕", "🍵", "🧃", "🥤",
      "🧋", "🍶", "🍾", "🍷", "🍸", "🍹", "🍺", "🍻", "🥂", "🥃",
      "🧊", "🍽️", "🍴", "🥄", "🔪", "🏺", "⚽", "🏀", "🏈", "⚾",
      "🥎", "🎾", "🏐", "🏉", "🥏", "🎱", "🪀", "🏓", "🏸", "🏒",
      "🏑", "🥍", "🏏", "🪃", "🥅", "⛳", "🪁", "🏹", "🎣", "🤿",
      "🥊", "🥋", "🎽", "🛹", "🛼", "🛷", "⛸️", "🥌", "🎿", "⛷️",
      "🏂", "🪂", "🏋️", "🤼", "🤸", "🤺", "🤾", "🏌️", "🏇", "🏆",
      "🥇", "🥈", "🥉", "🏅", "🎖️", "🏵️", "🎗️", "🎫", "🎟️", "🎪",
      "🎭", "🩰", "🎨", "🎬", "🎤", "🎧", "🎼", "🎹", "🥁", "🪘",
      "🎷", "🎺", "🪗", "🎸", "🪕", "🎻", "🎲", "♟️", "🎯", "🎳",
      "🎮", "🎰", "🧩", "🚗", "🚕", "🚙", "🚌", "🚎", "🏎️", "🚓",
      "🚑", "🚒", "🚐", "🛻", "🚚", "🚛", "🚜", "🛵", "🏍️", "🛺",
      "🚲", "🛴", "🚂", "🚆", "🚄", "🚅", "🚈", "🚇", "🚝", "🚋",
      "✈️", "🛫", "🛬", "🚀", "🛸", "🚁", "🛶", "⛵", "🚤", "🛳️",
      "⛴️", "🚢", "⚓", "⛽", "🚧", "🚦", "🚥", "🗺️", "🏔️", "⛰️",
      "🌋", "🗻", "🏕️", "🏖️", "🏜️", "🏝️", "🏞️", "🏟️", "🏗️", "🏘️",
      "🏚️", "🏠", "🏡", "🏢", "🏣", "🏤", "🏥", "🏦", "🏨", "🏩",
      "🏪", "🏫", "🏬", "🏭", "🏯", "🏰", "💒", "🗼", "🗽", "⛪",
      "🕌", "🛕", "🕍", "⛩️", "🕋", "⛲", "⛺", "🌁", "🌃", "🏙️",
      "🌄", "🌅", "🌆", "🌇", "🌉", "🎠", "🛝", "🎡", "🎢", "💈",
    ],
  },
  {
    title: "Objects, Symbols & Arrows",
    emojis: [
      "⌚", "📲", "💻", "⌨️", "🖥️", "🖨️", "🖱️", "🖲️", "🕹️", "🗜️",
      "💽", "💾", "💿", "📀", "📼", "📷", "📸", "📹", "🎥", "📽️",
      "🎞️", "📞", "☎️", "📟", "📠", "📺", "📻", "🎙️", "🎚️", "🎛️",
      "🧭", "⏱️", "⏲️", "⏰", "🕰️", "⌛", "⏳", "📡", "🔋", "🪫",
      "🔌", "💡", "🔦", "🕯️", "🪔", "🧯", "🛢️", "💸", "💵", "💴",
      "💶", "💷", "🪙", "💰", "💳", "💎", "⚖️", "🪜", "🧰", "🪛",
      "🔧", "🔨", "⚒️", "🛠️", "⛏️", "🪚", "🔩", "⚙️", "🪤", "🧱",
      "⛓️", "🧲", "🔫", "💣", "🧨", "🔪", "🗡️", "⚔️", "🛡️", "🚬",
      "⚰️", "🪦", "⚱️", "🏺", "🔮", "📿", "🧿", "🪬", "💈", "⚗️",
      "🔭", "🔬", "🕳️", "🩹", "🩺", "🩻", "🩼", "🧬", "🦠", "🧫",
      "🧪", "🌡️", "🧹", "🪠", "🧺", "🧻", "🚽", "🚰", "🚿", "🛁",
      "🛀", "🧼", "🪥", "🪒", "🧽", "🧴", "🛎️", "🔑", "🗝️", "🚪",
      "🪑", "🛋️", "🛏️", "🛌", "🧸", "🪆", "🖼️", "🛍️", "🛒", "🎁",
      "🎈", "🎉", "🎊", "🪩", "🎎", "🏮", "🎐", "🧧", "✉️", "📩",
      "📨", "📧", "💌", "📥", "📤", "📦", "🏷️", "🪧", "📪", "📫",
      "📬", "📭", "📮", "📯", "📜", "📃", "📄", "📑", "🧾", "📊",
      "📈", "📉", "🗒️", "🗓️", "📆", "📅", "🗑️", "📇", "🗃️", "🗳️",
      "🗄️", "📋", "📁", "📂", "🗂️", "🗞️", "📰", "📓", "📔", "📒",
      "📕", "📗", "📘", "📙", "📚", "📖", "🔖", "🧷", "🔗", "📎",
      "🖇️", "📐", "📏", "🧮", "📌", "📍", "✂️", "🖊️", "🖋️", "✒️",
      "🖌️", "🖍️", "📝", "✏️", "🔍", "🔎", "🔏", "🔐", "🔒", "🔓",
      "❤️", "🧡", "💛", "💚", "💙", "💜", "🤎", "🖤", "🩶", "🤍",
      "🩷", "💘", "💝", "💖", "💗", "💓", "💞", "💕", "💌", "💟",
      "❣️", "💔", "❤️‍🔥", "❤️‍🩹", "💯", "💢", "💥", "💫", "💦", "💨",
      "🕳️", "💬", "👁️‍🗨️", "🗨️", "🗯️", "💭", "💤", "💮", "♨️", "💈",
      "🛑", "🕛", "🕐", "🕑", "🕒", "🕓", "🕔", "🕕", "🕖", "🕗",
      "🕘", "🕙", "🕚", "🔄", "🔃", "🔙", "🔚", "🔛", "🔜", "🔝",
      "🛐", "⚛️", "🕉️", "✡️", "☸️", "☯️", "✝️", "☦️", "☪️", "☮️",
      "🕎", "🔯", "♈", "♉", "♊", "♋", "♌", "♍", "♎", "♏",
      "♐", "♑", "♒", "♓", "⛎", "🔀", "🔁", "🔂", "▶️", "⏩",
      "⏭️", "⏯️", "◀️", "⏪", "⏮️", "🔼", "⏫", "🔽", "⏬", "⏸️",
      "⏹️", "⏺️", "⏏️", "🎦", "🔅", "🔆", "📶", "🛜", "📳", "📴",
      "♀️", "♂️", "⚧️", "✖️", "➕", "➖", "➗", "🟰", "♾️", "‼️",
      "⁉️", "❓", "❔", "❕", "❗", "〰️", "💱", "💲", "⚕️", "♻️",
      "⚜️", "🔱", "📛", "🔰", "⭕", "✅", "☑️", "✔️", "❌", "❎",
      "➰", "➿", "〽️", "✳️", "✴️", "❇️", "©️", "®️", "™️", "#️⃣",
      "*️⃣", "0️⃣", "1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣",
      "9️⃣", "🔟", "🔠", "🔡", "🔢", "🔣", "🔤", "🅰️", "🆎", "🅱️",
      "🆑", "🆒", "🆓", "ℹ️", "🆔", "Ⓜ️", "🆕", "🆖", "🅾️", "🆗",
      "🅿️", "🆘", "🆙", "🆚", "🈁", "SA_placeholder".replace("SA_placeholder", "🈂️"),
      "🈷️", "🈶", "🈯", "🉐", "🈹", "🈚", "🈲", "🉑", "🈸", "🈴",
      "🈳", "㊗️", "㊙️", "🈺", "🈵", "🔴", "🟠", "🟡", "🟢", "🔵",
      "🟣", "🟤", "⚫", "⚪", "🟥", "🟧", "🟨", "🟩", "🟦", "🟪",
      "🟫", "⬛", "⬜", "◼️", "◻️", "◾", "◽", "▪️", "▫️", "🔶",
      "🔷", "🔸", "🔹", "🔺", "🔻", "💠", "🔘", "🔳", "🔲",
    ],
  },
  {
    title: "All Flags",
    emojis: ALL_FLAG_EMOJIS,
  },
];

function applySkinTone(emoji, tone) {
  if (!tone || !SKIN_TONE_BASE_EMOJIS.has(emoji)) return emoji;
  return `${emoji}${tone}`;
}

function normalizeReactionEntries(reactions) {
  if (!reactions || typeof reactions !== "object") return [];
  return Object.entries(reactions)
    .map(([emoji, value]) => {
      if (Array.isArray(value)) {
        return { emoji, count: value.length, users: value };
      }
      const num = Number(value || 0);
      return { emoji, count: num, users: [] };
    })
    .filter((item) => item.count > 0);
}

export default function ReactionBar({
  reactions = {},
  currentUserId = "current-user",
  onToggleReaction,
  compact = false,
}) {
  const [skinTone, setSkinTone] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [showToneRow, setShowToneRow] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [customEmojiInput, setCustomEmojiInput] = useState("");

  const containerRef = useRef(null);

  useEffect(() => {
    if (!pickerOpen) return;
    function handleOutsideClick(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setPickerOpen(false);
        setShowToneRow(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("touchstart", handleOutsideClick);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("touchstart", handleOutsideClick);
    };
  }, [pickerOpen]);

  const activeReactions = useMemo(
    () => normalizeReactionEntries(reactions),
    [reactions],
  );

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return BASE_EMOJI_GROUPS.map((group) => {
      const mapped = group.emojis.map((base) => applySkinTone(base, skinTone));
      if (!q) return { title: group.title, emojis: mapped };
      return {
        title: group.title,
        emojis: mapped.filter((em) => em.toLowerCase().includes(q)),
      };
    }).filter((g) => g.emojis.length > 0);
  }, [skinTone, searchQuery]);

  function handleSelectEmoji(rawEmoji) {
    const finalEmoji = applySkinTone(rawEmoji, skinTone);
    onToggleReaction?.(finalEmoji);
    setPickerOpen(false);
    setShowToneRow(false);
  }

  function handleAddCustomEmoji(e) {
    e.preventDefault();
    const trimmed = customEmojiInput.trim();
    if (!trimmed) return;
    const grapheme =
      typeof Intl !== "undefined" && Intl.Segmenter
        ? [...new Intl.Segmenter().segment(trimmed)][0]?.segment || trimmed
        : trimmed;
    handleSelectEmoji(grapheme);
    setCustomEmojiInput("");
  }

  function hasReacted(entry) {
    return Array.isArray(entry.users) && entry.users.includes(currentUserId);
  }

  return (
    <div
      ref={containerRef}
      style={{
        position: "relative",
        display: "flex",
        flexDirection: "column",
        gap: 6,
        marginTop: compact ? 4 : 8,
      }}
    >
      {activeReactions.length > 0 && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 5,
          }}
        >
          {activeReactions.map((entry) => {
            const mine = hasReacted(entry);
            return (
              <button
                key={entry.emoji}
                type="button"
                onClick={() => onToggleReaction?.(entry.emoji)}
                aria-pressed={mine}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  padding: "3px 8px",
                  borderRadius: 999,
                  border: mine
                    ? "1px solid #38bdf8"
                    : "1px solid rgba(148, 163, 184, 0.25)",
                  background: mine
                    ? "rgba(2, 132, 199, 0.24)"
                    : "rgba(15, 23, 42, 0.7)",
                  color: "#f8fafc",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                <span style={{ fontSize: 14, lineHeight: 1 }}>{entry.emoji}</span>
                <span>{entry.count}</span>
              </button>
            );
          })}
        </div>
      )}

      <div
        style={{
          display: "inline-flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 4,
          padding: "4px 6px",
          borderRadius: 999,
          background: "#1e293b",
          border: "1px solid rgba(148, 163, 184, 0.2)",
          alignSelf: "flex-start",
        }}
      >
        {QUICK_REACTIONS.map((baseEmoji) => {
          const toned = applySkinTone(baseEmoji, skinTone);
          const existing = activeReactions.find((r) => r.emoji === toned);
          const mine = existing ? hasReacted(existing) : false;

          return (
            <button
              key={baseEmoji}
              type="button"
              onClick={() => handleSelectEmoji(baseEmoji)}
              aria-label={`React with ${toned}`}
              style={{
                width: compact ? 28 : 32,
                height: compact ? 28 : 32,
                borderRadius: "50%",
                border: mine
                  ? "1px solid #38bdf8"
                  : "1px solid transparent",
                background: mine
                  ? "rgba(56, 189, 248, 0.22)"
                  : "transparent",
                color: "#f8fafc",
                fontSize: compact ? 15 : 17,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                padding: 0,
              }}
            >
              {toned}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setPickerOpen((prev) => !prev)}
          aria-label="More emojis"
          aria-expanded={pickerOpen}
          style={{
            width: compact ? 28 : 32,
            height: compact ? 28 : 32,
            borderRadius: "50%",
            border: pickerOpen
              ? "1px solid #38bdf8"
              : "1px solid rgba(148, 163, 184, 0.3)",
            background: pickerOpen ? "#0284c7" : "#0f172a",
            color: "#f8fafc",
            fontSize: 16,
            fontWeight: 700,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            padding: 0,
          }}
        >
          +
        </button>
      </div>

      {pickerOpen && (
        <div
          role="dialog"
          aria-label="Emoji picker"
          style={{
            position: "absolute",
            bottom: "calc(100% + 6px)",
            left: 0,
            zIndex: 10000,
            width: "min(350px, 90vw)",
            maxHeight: 370,
            display: "flex",
            flexDirection: "column",
            background: "#0f172a",
            color: "#f8fafc",
            border: "1px solid rgba(148, 163, 184, 0.28)",
            borderRadius: 14,
            boxShadow: "0 18px 40px rgba(0, 0, 0, 0.6)",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "8px 10px",
              background: "#1e293b",
              borderBottom: "1px solid rgba(148, 163, 184, 0.18)",
            }}
          >
            <button
              type="button"
              onClick={() => setShowToneRow((s) => !s)}
              aria-label="Choose skin tone"
              style={{
                padding: "5px 8px",
                borderRadius: 8,
                border: "1px solid rgba(148, 163, 184, 0.28)",
                background: showToneRow ? "#0284c7" : "#0f172a",
                color: "#f8fafc",
                fontSize: 14,
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              {`👍${skinTone}`}
            </button>

            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter emoji..."
              style={{
                flex: 1,
                minWidth: 0,
                padding: "6px 10px",
                borderRadius: 8,
                border: "1px solid rgba(148, 163, 184, 0.25)",
                background: "#0f172a",
                color: "#f8fafc",
                fontSize: 12,
              }}
            />
          </div>

          {showToneRow && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 4,
                padding: "6px 10px",
                background: "#172033",
                borderBottom: "1px solid rgba(148, 163, 184, 0.15)",
              }}
            >
              {SKIN_TONE_MODIFIERS.map((item) => {
                const selected = skinTone === item.tone;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-label={`${item.label} skin tone`}
                    onClick={() => {
                      setSkinTone(item.tone);
                      setShowToneRow(false);
                    }}
                    style={{
                      width: 34,
                      height: 32,
                      borderRadius: 8,
                      border: selected
                        ? "2px solid #38bdf8"
                        : "1px solid transparent",
                      background: selected
                        ? "rgba(56, 189, 248, 0.2)"
                        : "transparent",
                      fontSize: 18,
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    {`👍${item.tone}`}
                  </button>
                );
              })}
            </div>
          )}

          <form
            onSubmit={handleAddCustomEmoji}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "6px 10px",
              background: "#172033",
              borderBottom: "1px solid rgba(148, 163, 184, 0.15)",
            }}
          >
            <input
              type="text"
              value={customEmojiInput}
              onChange={(e) => setCustomEmojiInput(e.target.value)}
              placeholder="Or type/paste any emoji..."
              aria-label="Type or paste any emoji"
              style={{
                flex: 1,
                minWidth: 0,
                padding: "5px 8px",
                borderRadius: 8,
                border: "1px solid rgba(148, 163, 184, 0.25)",
                background: "#0f172a",
                color: "#f8fafc",
                fontSize: 14,
              }}
            />
            <button
              type="submit"
              style={{
                padding: "5px 10px",
                borderRadius: 8,
                border: "none",
                background: "#0284c7",
                color: "#f8fafc",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              Use
            </button>
          </form>

          <div
            style={{
              overflowY: "auto",
              padding: "8px 10px 12px",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            {filteredGroups.map((group) => (
              <div key={group.title}>
                <div
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    color: "#94a3b8",
                    marginBottom: 6,
                  }}
                >
                  {group.title}
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(8, 1fr)",
                    gap: 4,
                  }}
                >
                  {group.emojis.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => handleSelectEmoji(emoji)}
                      style={{
                        height: 34,
                        borderRadius: 8,
                        border: "none",
                        background: "transparent",
                        fontSize: 20,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        cursor: "pointer",
                        padding: 0,
                      }}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
