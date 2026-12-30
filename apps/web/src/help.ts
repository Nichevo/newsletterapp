/**
 * The notes behind each "?" in Settings. Each says what the setting does, its
 * usual value and the trade-off; `fixed` names any limit behind it that isn't a
 * setting. Keep them short: two to four sentences.
 */
export interface HelpEntry {
  title: string;
  text: string[];
  fixed?: string;
}

const h = (title: string, text: string[], fixed?: string): HelpEntry => ({ title, text, ...(fixed ? { fixed } : {}) });

export const HELP = {
  // ---------- Settings > Reading (this device only) ----------
  textSize: h('Text size', [
    'How big article text is in the reader. Lists and menus stay the same size.',
    'Saved on this device only, so the phone and the PC can differ.',
  ]),
  inboxView: h('Inbox view', [
    'Compact shows one line per item, Card adds a short preview, Expanded shows the whole AI summary in the list so you can read without opening.',
    'Usual: Card. The icon at the top of the inbox cycles through them. Saved on this device only.',
  ]),
  cardView: h('Card view', [
    'What a Card row shows: how many preview lines (from the summary, or the start of the text) and whether tags and the category show under it.',
  ]),
  expandedView: h('Expanded view', [
    'What an Expanded row shows. Off for "Whole summary" cuts it to 4 lines. Key points and "why it matters" only appear once the PC has summarised the item.',
  ]),
  inboxKeys: h('Key sentences in the lists', [
    'Shows the coloured key sentences under each row in Card and Expanded view, so you can skim without opening.',
    'Colours picks which kinds show; How many picks how many per item.',
  ], 'All shows up to 200 per item; a note says when some are left out.'),
  swipe: h('Swipe to mark read', [
    'Which way you swipe a row to mark it read. The other way saves it for later.',
    'Pull a little further for the long version (how far is set in Settings > Reading): on the read side it marks it read as Not interested; on the save side it stars it as Interesting and marks it read. The label changes when you pass the point, and the phone gives a little buzz.',
    'Usual: right. The side is saved on this device only.',
  ], 'Both distances are set in Settings > Reading: a swipe counts after 88 pixels to start with, the long version after 130. The distances are saved with your account, so they stick across browsers and devices.'),
  openIn: h('Live page for Reddit and YouTube', [
    'When you open the live page of a Reddit or YouTube post on an Android phone, whether it opens in their app or in the browser.',
    'If the app is not installed, the browser opens it anyway.',
  ]),
  notesPlace: h('AI notes card', [
    'Where answers to your highlight questions show in an article: at the top, or at the bottom with a small "notes ↓" tag at the top.',
    'Tapping a highlight jumps to its note either way.',
  ]),
  hideSponsored: h('Hide sponsored sections', [
    'Folds away blocks that look like sponsor messages in newsletters, with a note saying how many and a tap to show them.',
    'Saved on this device only.',
  ], 'A block over about 1,500 characters is never treated as sponsored.'),
  adverts: h('Adverts', [
    'The AI on your PC also says whether an item is only an advert (a sale, a product launch, "upgrade to paid") and where an ad tacked onto the end of a real article starts.',
    'Move: adverts leave the Inbox for the Adverts view (Filters > Show). Label only: they stay, with an Advert label. Off: the AI is not asked.',
    'In the reader, "Not an advert" puts one back for good, and "Advert?" marks one the AI missed. Ads at the end are hidden, never cut: "Show" brings them back.',
  ], 'Only items the AI summarises are checked; saved or starred items never move.'),
  myTags: h('Your tags', [
    'Tags you add with + Tag in the reader stay on that item, even when the AI summarises it again; ones you take off stay off.',
    'With the switch on, the AI is also given your most used tags and told to use the same wording when a new item is mainly about one of them, never for loosely related ones. It still picks at most three tags.',
    'If one turns up too often, take it off those items, or turn the switch off. Items already summarised are never changed.',
  ], 'Up to 40 of your tags are passed on, most used first. About 30 extra words per summary request.'),
  readingTime: h('Reading', [
    'These choices are saved on this device only, so the phone and the PC can differ.',
  ], 'An article counts as finished in Reading statistics once you have scrolled 70% of it.'),
  readingSpeed: h('Reading speed', [
    'How many words a minute you read, for the minutes shown on each item and for the length hint in Key sentences. Usual: 230.',
    'Saved on this device only.',
  ]),
  topLean: h('Top sort leans towards', [
    'The Top sort gives every recent item a score. Balanced mixes how much you engage with its source, what the summary says, stars and saves, and freshness.',
    'Newest lets age count for much more, so today’s items rise. Favourites lets the sources you read, save and star most count for more, and age for less. The weekly and monthly reviews use the same score.',
  ], 'A change shows within a minute or so; the last 7 days of items are rescored.'),
  likelyShare: h('Likely interesting shows', [
    'Your PC compares recent items with the ones you starred, and flags the closest as Likely interesting. Fewer shows the closest 10%, Normal 15%, More 25%.',
  ], 'Needs at least 5 starred items, looks at the last 30 days, and never flags an item that is not fairly close.'),
  topicSkips: h('Topics you skip', [
    'The same levels as for sources (Not interested, Skipped, Glanced, Read the summary, Read the article, Kept), grouped by the topic tags the AI gives each item. A topic shows here when you skip or mark Not interested well more than your usual share of its items.',
    'Skipped from one source, read from others: a topic you nearly always skip from one source, though you go further with it from the others. For feeds and websites, one tap adds the word to that source\'s skip list, so new posts mentioning it in the title stay out.',
  ], 'Topics need 8 items in the last 90 days, and a source 5 items under a topic. Worked out at most every 6 hours.'),
  unlikely: h('Probably not for you', [
    'Your PC compares recent unread items with the ones you marked Not interested (a long swipe on the read side) and with your stars. An item close to your Not interested marks, and not closer to your stars, is flagged "Probably not for you".',
    'Flagged items sink in the Top sort and show a small tag. With the switch on, they also leave the All and Unread lists; the "Probably not for you" view in the filter always has them, so nothing is lost.',
  ], 'Needs at least 5 Not interested marks and the PC helper running. Uses the same share of items as Likely interesting, and looks at the last 30 days.'),
  storyDays: h('Join a story across', [
    'How far apart in time two articles can be and still join the same story. Longer catches slow-moving stories (court cases, product launches) but risks joining unrelated follow-ups.',
    'Usual: 30 days. A change applies to new articles.',
  ], 'The same news from several sources is still only grouped as one inbox row within 2 days.'),

  // ---------- Settings > Stories ----------
  storyGroup: h('Same news as one inbox row', [
    'When several sources cover the same news within 2 days, the inbox shows them as one row with the others folded under it.',
    'Off: every article gets its own row, though it still joins its story.',
  ]),
  storyNotes: h('What each new article adds', [
    'Your PC writes one short line saying what a new article adds to its story, shown on the story banner.',
    'Only for articles from the last 14 days, so turning it on never queues thousands of old ones.',
  ]),
  storyAuto: h('Summarise every story automatically', [
    'Your PC writes a summary of the whole story when it forms, and again when articles join (at most every 6 hours).',
    'Usual: off, as it keeps the PC busier. You can still ask for one on any story page, or switch it off for one story.',
  ]),
  storyCategories: h('Stories by category', [
    'Normal uses the matching level from Statistics > Stories. Stricter needs a closer match and a shared specific tag, which suits comics or anything whose titles look alike. Off keeps a category out of stories.',
    'A change applies to new articles; you are asked whether to rematch the old ones.',
  ], 'A story page shows up to 300 articles.'),

  // ---------- Settings > Reviews ----------
  reviewWeekly: h('Weekly review', [
    'A look back over the last 7 days, built on the day and hour you pick: top stories, stories that moved, topic trends, source changes, your stars and a few web findings.',
    'The charts and lists are ready at once; the PC writes the opening, story lines and findings when it is on.',
  ]),
  reviewMonthly: h('Monthly review', [
    'Built on the 1st for the month before, with a longer view: how stories ran over 6 months, your interests over the year, a source review and a category check.',
  ]),
  reviewWhen: h('When reviews are built', [
    'The hour, in the time zone you pick. The same time zone sets where a day starts in Reading statistics.',
  ]),
  reviewSearches: h('Web searches per review', [
    'How many Brave searches the PC may make for each review, from the monthly web search budget. Background terms are looked up on Wikipedia and cost nothing.',
    'If reviews feel thin, raise it, or tap Find more on a review. Mark findings Not useful so you can see here whether more searches help.',
  ]),
  reviewChart: h('Trend chart range', ['How far back the topic trend chart starts. You can change it on each review.']),
  reviewParts: h('Parts to include', ['Struck-through parts are left out of the next review. Each one can come back at any time.']),
  reviewSkip: h('Leave out categories', ['Items in struck-through categories never appear in Top of the week or Stories that moved.']),
  reviewDone: h('Done marks items read', [
    'Whether Mark review done also marks the lead stories and the items in the stories that moved as read. You can change it on each review.',
  ]),
  catchUp: h('Morning catch-up', [
    'A start-of-day review of what came in since the last catch-up you finished, for the items you would only skim. It shows in Review > Day, with a banner at the top of the inbox.',
    'Items you are likely to read stay in the inbox and show greyed: stories you follow, Likely interesting (except from sources you only ever skim the headlines of), saved pages, sources you often read in full, and sources you set to Always keep in my inbox. The rest is grouped into themes your PC makes, falling back to your categories, with a short overview. Clear marks a whole theme read, with Undo. Tap Keep on an article first to pull it out: Clear skips it and it stays unread in your inbox.',
    'A few articles worth reading first come at the top: big stories, and ones close to what you read. Clear leaves those, and anything your PC labelled information rather than news, since that should still be worth reading in a month. Clear too on a theme takes its information articles as well.',
    'Items cleared here count as skipped, not read, in Source value and your reading statistics.',
  ]),
  catchUpWhen: h('When it is built', [
    'Every morning at the hour you pick (in the time zone beside it), if at least the number you set came in since the last catch-up you finished. It can also be built after a long break: when you have been away for the hours you set and the pile reaches its own number. Break ones are never built overnight, before your morning hour.',
    'A catch-up is finished when you tap Done or Clear all, or clear every theme. If you didn\'t finish the last one, the next one rolls it in, going back up to two weeks, and the old one is closed. Catch up now on the Day tab makes one at any time, from everything unread or just since your last catch-up.',
  ]),
  catchUpLevel: h('How much to catch', [
    'Light takes only the top layer: Probably skip (adverts, Probably not for you, sources you often mark Not interested) and sources you nearly always skip. Normal takes everything except the likely reads. Deep also takes sources you read in full now and then (sources you usually read in full stay out on every setting).',
    'This sets where the dial starts; you can turn it on the catch-up itself any morning.',
  ]),
  expiryDays: h('How long news waits', [
    'Counted from the night after the article came in. News leaves in the small hours, never while you are reading, and always with at least a day\'s notice: an Expires tag shows on its row for the last two days.',
    'Changing this counts from when each article came in, so a shorter wait can let more go the next night.',
  ]),
  expiryLabel: h('News or information', [
    'Your PC decides this while it writes the summary, so it costs no extra PC time. News is something that will be out of date in a week or two: announcements, prices, results, who said what. Information should still be worth reading in a month: guides, essays, lessons learned, research, maps, charts, comics, even when they are about something recent.',
    'When it isn\'t sure it says so, and the article is treated as information. Articles without a summary have no label and never expire.',
  ]),
  reviewInbox: h('Also put each review in the inbox', [
    'Adds a short article with the opening and a link to the whole review to your inbox once the PC has written it. Off: reviews only show in the Review tab.',
  ]),

  // ---------- Your sources > Categories ----------
  categories: h('Categories', [
    'Your own list of categories. Each source has a usual category (set on its page); keyword rules can override it for one item; otherwise the AI suggests one.',
  ]),
  keywordRules: h('Keyword rules', [
    'When an item’s subject or preview line contains any of the words, it gets that category, whatever its source’s usual one. Separate words with commas.',
    'Rules apply to new items as they arrive.',
  ]),

  // ---------- PC helper and AI ----------
  aiByKind: h('AI summaries by type', [
    'Which types of item go to the AI on your PC. Usual: newsletters on, feeds and websites off, since feeds can be busy.',
    'Switching a type on does new items only; a source’s own page can go back further or override this. Everything gets the free quick summary either way.',
  ], 'Each item gets 3 tries; after 5 failures in a row the AI pauses itself.'),
  aiMaxChars: h('Longest text the AI reads', [
    'How much of an item’s text the AI on your PC reads, in characters (24k is about 4,000 words). Anything past that is cut, so long articles and PDFs are summarised from their start.',
    'Bigger reads more but is slower and uses more of the graphics card’s memory; the PC sizes the model’s memory to fit. Usual: 24k. Applies to summaries, highlight questions and studies; key sentences send long articles in pieces of this size.',
  ]),
  pdfMaxPages: h('PDF pages to read', [
    'How many pages of a PDF your PC reads into the article. The rest are noted at the end with a link to the PDF. Usual: 60.',
    'More pages take the PC longer, and the AI still only reads as much text as the setting above allows.',
  ], 'A PDF keeps up to 40 pictures, and the PC downloads PDFs up to 60 MB.'),
  aiOffCategories: h('Categories without AI', [
    'Items in a struck-through category skip the AI, for things like comics where a summary adds nothing. A source set to AI On still goes.',
  ]),
  interests: h('Your interests', [
    'A short line about what you care about. The AI uses it for the "why it matters" line in summaries and when answering highlight questions.',
  ]),
  modelsMode: h('Everyday summaries use', [
    'The first model: the top switched-on model does every summary. Split: the switched-on models take a whole day each, in turn, to compare them without the PC swapping models all day.',
    'Use Move up and Move down to set the order.',
  ]),
  summaryPrompts: h('Summary prompts', [
    'The instructions the AI follows. The Default prompt is used unless a category or a source has its own; a source’s prompt wins over its category’s.',
    'Changes apply to new summaries only.',
  ]),
  testModels: h('Test models side by side', [
    'Runs the Default prompt on your 20 latest newsletters with up to 3 models, so you can compare them before choosing. Thumbs up or down each answer to keep score.',
    'Test runs count towards usage but are never stopped by the limits.',
  ]),

  // ---------- AI usage and cost ----------
  aiLimits: h('Limits for local AI', [
    'Caps on how many minutes of AI work your PC does per hour, per day and per session. Empty means no limit, which is the usual.',
    'At a limit the PC finishes the item it is on, then waits; items queue up meanwhile.',
  ]),
  aiRest: h('Rest between sessions', [
    'AI work with no gap this long counts as one session. After the session limit, the PC rests this long before carrying on. Usual: 15 minutes.',
  ]),
  aiCost: h('Cost settings', [
    'Used for the running cost estimate only; nothing is limited by it. Electricity is measured from the GPU while it works; wear shares the hardware’s loss in value over the hours it works hard, games included.',
  ]),

  // ---------- Web search ----------
  searchBudget: h('Searches per month', [
    'How many Brave searches the app may use in a calendar month. Set it to your plan’s allowance, less anything else using the same key.',
    'Highlight questions come first: summaries stop searching when less than a tenth is left. When it runs out, answers carry on without searching and say so.',
  ]),
  summarySearch: h('Summaries with web search', [
    'Summaries for the categories or sources you pick also search the headline, adding a "Background" line and "Other coverage" links. One search per summary.',
    'Off everywhere until you switch it on here.',
  ]),

  // ---------- Key sentences ----------
  ksMinWords: h('Articles longer than', [
    'On Auto, only articles at least this long get key sentences. Usual: 1,500 words, about 6 to 7 minutes of reading.',
    'Shorter ones can still be done from the reader.',
  ]),
  ksCategories: h('Key sentences by category', [
    'Auto goes by length; Always does every article; Never skips them. A source’s own setting wins over its category.',
  ]),
  ksBackdate: h('Do older articles too', [
    'Key sentences are only found for articles summarised after you switched them on. These buttons send long articles from the last few days as well.',
  ]),
  ksPerSection: h('Per section', [
    'Roughly how many sentences are marked in each section of an article: Light about 1, Normal about 2, More about 3.',
  ]),
  ksMaxShare: h('At most this much coloured', [
    'A cap on the share of an article’s sentences that get a colour, so long pieces don’t turn into a colouring book. Between 3% and 40%.',
  ], 'At most 400 sentences are kept per article.'),
  ksSkim: h('Open in Skim mode', ['Skim fades everything except the key sentences. You can switch it in the reader either way.']),
  ksIndex: h('Index under long articles', [
    'Lists the people, organisations, places and terms an article names; tap one to jump to each mention. Also feeds the Topics map.',
  ]),
  ksStudies: h('Collect studies and source links', [
    'One short extra step per article that looks only at sentences mentioning a study, report or survey. They collect in Studies, where you can spot the same study quoted differently.',
  ], 'Up to 25 studies and 60 links per article.'),
  ksLinksAll: h('Show links only one article uses', [
    'Off: a source link shows under an article only once another article links to the same page, to keep clutter down.',
  ]),
  ksColours: h('Colours and what they mean', [
    'The five kinds of key sentence. The names and meanings are sent to the model, so changing a meaning changes what it looks for. Switch a kind off to stop marking it.',
  ]),
  ksModel: h('Key sentences model', [
    'Which model finds key sentences. The answer is only sentence numbers and kinds, so a smaller, quicker model often does well. Usual: the same as summaries.',
  ], 'Long articles are sent in pieces the size of "Longest text the AI reads".'),
  ksExtra: h('Extra instructions', ['Added to the key sentences prompt, for things like "prefer sentences with numbers".']),
  ksRoundups: h('Link roundups', [
    'Lists of links (daily roundups, "what we’re reading") are skipped on Auto. An article counts as one when it has at least this many links per 100 words, or its paragraphs are shorter than this on average.',
  ]),

  // ---------- A source's own page ----------
  srcCategory: h('Category', [
    'The usual category for everything from this source, old and new. A keyword rule can still override it for one item.',
  ]),
  srcAi: h('AI summaries for this source', [
    'Default follows Settings (by type and category). On or Off overrides that for this source only. Switching on lets you go back over older items too, which adds them to the PC’s queue.',
  ]),
  srcCatchUp: h('Morning catch-up for this source', [
    'On: its items always stay in your inbox and never go into a catch-up theme to clear, whatever the dial says. Right for comics and the sources you always read.',
    'Off: the catch-up decides from how you read the source. When you keep or read in full a couple of its items from themes, the catch-up offers to turn this on.',
  ]),
  srcExpiry: h('Expiring news for this source', [
    'On: nothing from this source ever expires, news or not. The app offers this after you put back three of its articles.',
    'Off: decided per article. Unread news can leave the inbox once it has waited its days; information, and anything you have shown you want, stays.',
  ]),
  srcKeys: h('Key sentences for this source', [
    'Auto goes by length, Always does every item, Never skips this source (right for link roundups). Wins over the category setting.',
  ]),
  srcCheckEvery: h('Check every', [
    'How often the app looks for new posts. Auto (feeds only) learns when the feed usually posts and checks more often around then, and every 8 hours outside those times.',
    'More often finds posts sooner but uses more of the free Cloudflare allowance.',
  ]),
  srcFetchedBy: h('Fetched by', [
    'Cloudflare checks the feed even when your PC is off. Your PC is for sites that turn Cloudflare away; the app switches by itself after 3 refusals in a row.',
  ], 'Cloudflare checks up to 10 feeds each run; the rest wait for the next run or for the PC.'),
  srcFullText: h('Full articles', [
    'Teasers only: when a feed post is under 150 words, your PC fetches the whole article from the site. Always: every post. Never: keep what the feed gives.',
  ], 'If the PC has not fetched the article within 12 hours, the AI summarises the teaser instead.'),
  srcLinkHint: h('Only links containing', [
    'For website watches: only links whose address contains this text count as new posts, e.g. /blog/ or /comic/. Leave empty to take every article-like link.',
  ], 'Up to 10 new articles are fetched per check.'),
  srcOldLinks: h('Skip links older than', [
    'Links on the page whose address carries a date (like /2024/05/) older than this are skipped, so a watched page does not pull in its archive. Never takes them all.',
    'Usual: 30 days. Links without a date are always taken.',
  ]),
  srcRedditComments: h('Reddit comments to add', [
    'How many of the top comments your PC adds under each Reddit post. None skips the PC’s fetch for this subreddit altogether. Usual: 8.',
    'Pairs well with "Bring new posts in" so the comments have time to build up.',
  ]),
  news: h('News', [
    'Your PC asks Newsdesk every 15 minutes if there is anything worth sending. Usually there isn’t: Newsdesk makes a morning, midday and evening page, plus extra ones for big news. The times and what counts as big are set in Newsdesk, under System > Reader news.',
    'Only the latest page is kept, and the next one replaces it. News never goes into your inbox, search, tags, stories, reviews or statistics, and the AI doesn’t read it. Keep on an article saves a copy to your inbox, like Add > Just one page.',
    'Switching this off stops your PC asking, and removes the page.',
  ], 'At most 8 updates a day. A page over 24 hours old isn’t shown. Stories you’ve opened show quieter for 3 days.'),
  newsExtras: h('Extra updates for big news', [
    'On: big, fast-growing or local stories can bring an update between the regular ones. Off: only the morning, midday and evening pages.',
  ]),
  newsForYou: h('For you in News', [
    'Stories Newsdesk thinks match your interests, with the reason. Off: your PC leaves these out, so the reasons never leave it. Turning it on shows from the next update. Newsdesk has its own switch for this too.',
  ]),
  newsMarkets: h('Market moves under Economy', [
    'MarketMonitor on your PC makes a page after Wall Street closes and again after the Australian market closes, plus up to two extra ones on unusual days. Your PC sends it here, and it shows under the stories when you pick Economy in News.',
    'Your holdings, watchlists and alerts are never in it. Prices are from when the page was made, not live.',
    'Only the latest one is kept. Switching this off removes it.',
  ], 'At most 4 updates a day. Hidden once it is over 4 days old.'),
  srcBrowser: h('Needs a browser', [
    'For pages built by JavaScript, which look empty to a plain fetch. Your PC opens them in a hidden Edge or Chrome window. Slower, so only when needed.',
  ]),
  srcPicture: h('Show the picture in the inbox', [
    'For comics and picture feeds: the inbox row shows the post’s main picture, in Expanded view. Your PC picks the strip rather than the site logo.',
  ]),
  srcBundle: h('Group new posts into one item', [
    'For sources that post in bursts: each check’s new posts arrive as one item listing them all, instead of one item each.',
  ]),
  srcFollowLink: h('Fetch the article it links to', [
    'For link sites like Techmeme: the PC fetches the article the post points to, and lists the "More" links as other coverage of the story.',
  ]),
  srcPostFilter: h('Which posts get in', [
    'Only posts mentioning: a post must have one of these words in its title. Skip posts mentioning: posts with any of these are left out. Separate words with commas.',
    'Left-out posts are only remembered as seen. Changes apply to new posts.',
  ]),
  srcWait: h('Bring new posts in', [
    'Wait until a post is this old before it comes in, so votes and comments build up first. Handy for Reddit. Usual: straight away.',
  ]),
  srcFloodGuard: h('Flood guard', [
    'Past this many new posts in a day, extra posts skip the inbox. Go to Archived keeps them searchable but away from the AI; Bin them drops them for good. Usual: 30 a day.',
  ], 'Each check brings in at most 25 new posts; any more come in with the next check if they are still in the feed.'),
  srcValue: h('How you read this source', [
    'Each item gets the furthest level you reached: Not interested (you said so), Skipped (marked read with under 4 seconds looking at it, or left unread for two weeks), Glanced (4 to 15 seconds), Read the summary (15+ seconds with the AI summary in view, in the inbox or the reader), Read the article (30+ seconds in the article, scrolled most of it, or opened the Live page), Kept (starred, saved or highlighted).',
    'Inbox time only counts for the row at the reading line, a third of the way down the screen, while you are not flicking past.',
    'The value is the average of 0 (Not interested, Skipped), 10 (Glanced), 50 (Summary), 80 (Article) and 100 (Kept). Visits from before this was added count their reader time as article time.',
  ], 'Information only: the app never pauses or removes a source on its own. Not now hides the suggestion on this device for 60 days.'),
} satisfies Record<string, HelpEntry>;

export type HelpTopic = keyof typeof HELP;
