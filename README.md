# Book IT - Discord Betting Competition Bot

A sophisticated Discord bot for managing monthly sports betting competitions with OCR screenshot validation and automated grading capabilities.

## Features

### Core Functionality
- **Monthly betting competitions** with automatic resets on the 1st of each month
- **OCR screenshot validation** using Tesseract.js to verify bet details
- **SportsGameOdds API integration** for automated grading of completed games
- **Units-based scoring** system (everyone starts at 100u monthly)
- **Real-time leaderboards** with automatic updates
- **Comprehensive bet tracking** and history management
- **Anti-cheat measures** with confidence scoring and validation alerts

### Bot Commands

#### User Commands
- `/logbet` - Log a new bet with screenshot and caption
- `/myunits` - Check your current units and betting stats
- `/leaderboard` - View the monthly leaderboard
- `/pendingbets` - View your pending bets awaiting grading
- `/bethistory` - View your complete betting history
- `/ping` - Check bot health and latency

#### Moderator Commands
- `/grade` - Manually grade pending bets
- `/flaggedbets` - View bets flagged for review due to validation issues
- `/analyzescreenshot` - Re-analyze bet screenshots with OCR

### Advanced Features

#### OCR Screenshot Validation
- Automatically analyzes bet screenshots using Tesseract.js OCR
- Validates stake amounts, odds, bet types, and team matchups
- Flags suspicious bets for manual review with detailed warnings
- Provides confidence scores for each submitted bet
- Cross-references user input against screenshot content

#### Automated Grading System
- Integrates with SportsGameOdds API for real-time game results
- Automatically grades moneyline bets for completed games
- Supports multiple sports leagues (NFL, NBA, MLB, NHL, NCAA)
- Falls back to manual grading for complex bets (parlays, props)
- Updates user totals and leaderboard automatically

#### Anti-Cheat Protection
- Screenshot requirement for all bet submissions
- OCR validation against user-entered data
- Bet timing validation to prevent late submissions
- Audit trails for all grading actions
- Suspicious activity alerts for moderators

## Installation

### Prerequisites
- Node.js 16+ installed on your system
- Discord Bot Token from Discord Developer Portal
- Discord server with appropriate channels set up

### Quick Setup

1. **Install dependencies**
```bash
npm install
```

2. **Configure the bot**
Edit `config.json` with your Discord server details:
```json
{
"DISCORD_TOKEN": "YOUR_DISCORD_BOT_TOKEN",
"RATE_LIMIT_SECONDS": 10,
"MOD_CHANNEL_ID": "YOUR_MOD_CHANNEL_ID",
"MOD_ROLE_ID": "YOUR_MOD_ROLE_ID",
"GRADED_BETS_CHANNEL_ID": "YOUR_GRADED_BETS_CHANNEL_ID",
"LEADERBOARD_CHANNEL_ID": "YOUR_LEADERBOARD_CHANNEL_ID",
"SPORTS_API_KEY": "YOUR_API_KEY"
}
```

3. **Set up Discord channels**
Create these channels in your Discord server:
- `#leaderboard` - For the monthly leaderboard display
- `#graded-bets` - Shows graded bet results
- `#mod-notifications` - Moderator alerts for flagged bets

4. **Create moderator role**
- Create a role for moderators (e.g., "Betting Mod")
- Copy the role ID to your config.json

5. **Run the bot**
```bash
npm start
```

## Usage Guide

### For Users

#### Logging a Bet
1. Use the `/logbet` command
2. Upload a clear screenshot of your bet slip
3. Enter caption with bet details: `"2u @ +336 NFL Chiefs vs Bills"`
4. Bot analyzes screenshot and validates details automatically
5. Receive confirmation with bet ID and confidence score

#### Supported Caption Formats
- `"2u @ +336"` - 2 units at +336 odds
- `"1.5u -120 straight"` - 1.5 units at -120 odds, straight bet
- `"3u parlay +475 NFL"` - 3 units parlay at +475 odds, NFL
- `"1u Chiefs vs Bills +200"` - 1 unit on Chiefs vs Bills at +200

#### Understanding Validation
- **Green**: Bet validated successfully, pending grading
- **Yellow**: Minor warnings detected, manual review may be needed
- **Orange**: Bet flagged for moderator review due to validation issues

### For Moderators

#### Grading Bets
1. Use `/grade` command with bet ID and result
2. Available results: WIN, LOSS, PUSH, VOID, CASHOUT
3. For cashouts, specify the returned units amount
4. Bot automatically calculates units change and updates totals

#### Managing Flagged Bets
1. Use `/flaggedbets` to view bets requiring attention
2. Use `/analyzescreenshot` to re-run OCR analysis
3. Manually grade with `/grade` after reviewing issues
4. Check confidence scores to prioritize reviews

## Technical Details

### Bet Calculation Examples
- **WIN at +336**: 2u stake → +6.72u profit (2 × 336/100)
- **WIN at -120**: 1u stake → +0.83u profit (1 × 100/120)
- **LOSS**: Stake amount lost (e.g., -2u)
- **PUSH/VOID**: No units gained or lost (0u)
- **CASHOUT**: (Cashout amount - Original stake)

### Data Storage
**Bet Records Include:**
- Unique bet ID and user information
- Screenshot URL and original caption
- Parsed stake, odds, teams, and league
- OCR analysis results and confidence score
- Validation warnings and manual review flags
- Grading information and units calculation

**User Totals Track:**
- Monthly starting bankroll (100u)
- Current units balance
- Win/loss/push record
- Betting history and statistics

### API Integration

**SportsGameOdds API Features:**
- Real-time game scores and results
- Multiple sports league support
- Automatic bet outcome determination
- Rate limiting and error handling

**Supported Leagues:**
- NFL (American Football)
- NBA (Basketball)
- MLB (Baseball)
- NHL (Hockey)
- NCAA Football and Basketball

### Monthly Reset System
- Automatic reset on 1st of each month at 00:00 UTC
- Previous month data archived to history
- All users reset to 100 units starting balance
- Pending bets carry over with original month tracking

## Configuration

### Rate Limiting
- Default: 10 seconds between bet submissions
- Prevents spam and ensures quality submissions
- Configurable via `RATE_LIMIT_SECONDS`

### OCR Settings
- Uses English language detection
- Analyzes stakes, odds, bet types, teams
- Configurable confidence thresholds
- Fallback to manual validation when OCR fails

### Security Features
- Permission-based moderator commands
- Audit logging for all grading actions
- Screenshot requirement enforcement
- Anti-manipulation measures

## Troubleshooting

### Common Issues

**OCR Not Working Properly**
- Ensure screenshots are clear and high resolution
- Verify text is readable and not blurry
- Check that bet details are clearly visible
- Try re-uploading with better image quality

**API Rate Limits**
- SportsGameOdds API has usage quotas
- Auto-grading may be delayed during high traffic
- Manual grading always available as backup

**Bot Permissions**
- Ensure bot has "Send Messages" permission
- Verify "Embed Links" permission for rich embeds
- Check "Attach Files" permission for screenshots
- Confirm "Use Slash Commands" permission

**Database Issues**
- QuickDB stores data in local json.sqlite file
- Ensure write permissions in bot directory
- Regular backups recommended for production use

### Performance Tips
- Clear screenshot images improve OCR accuracy
- Consistent caption formatting reduces validation errors
- Regular moderator review of flagged bets maintains quality
- Monitor API usage to avoid rate limiting

## Support & Development

**Developer:** AmirDev  
**Fiverr Profile:** [https://www.fiverr.com/amirdev_78](https://www.fiverr.com/amirdev_78)

For custom modifications, additional features, or technical support, contact AmirDev through Fiverr.

### Built With
- Discord.js v14 - Discord API interaction
- Tesseract.js - OCR screenshot analysis
- QuickDB - Local database storage
- Axios - HTTP requests for sports API
- SportsGameOdds API - Live sports data

### Contributing
This bot was custom-built for betting competitions. For feature requests or modifications, please contact the developer through the Fiverr profile above.

## License

Custom development by AmirDev. For licensing and usage rights, contact the developer at [https://www.fiverr.com/amirdev_78](https://www.fiverr.com/amirdev_78).

## Disclaimer

This bot is designed for entertainment and competition purposes. Users are responsible for ensuring compliance with local gambling laws and regulations. The developer assumes no responsibility for misuse or legal issues arising from the bot's usage.