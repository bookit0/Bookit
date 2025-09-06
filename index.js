const { Client, GatewayIntentBits, EmbedBuilder, SlashCommandBuilder, REST, Routes, PermissionFlagsBits } = require('discord.js');
const QuickDB = require('quick.db');
const fs = require('fs');
const axios = require('axios');
const { v4: uuidv4 } = require('uuid');
const Tesseract = require('tesseract.js');

const config = JSON.parse(fs.readFileSync('./config.json', 'utf8'));
const db = new QuickDB.QuickDB();

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
    ]
});

const userCooldowns = new Map();
const SPORTS_API_KEY = config.SPORTS_API_KEY;
const SPORTS_API_BASE_URL = 'https://api.the-odds-api.com/v4';

function getCurrentMonthKey() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

async function analyzeScreenshot(imageUrl) {
    try {
        console.log('🔍 Analyzing screenshot with OCR...');
        
        const response = await axios.get(imageUrl, { responseType: 'arraybuffer' });
        const imageBuffer = Buffer.from(response.data, 'binary');
        
        const { data: { text } } = await Tesseract.recognize(imageBuffer, 'eng', {
            logger: () => {}
        });
        
        console.log('📝 OCR Text extracted:', text);
        return parseScreenshotText(text);
    } catch (error) {
        console.error('❌ Error analyzing screenshot:', error);
        return {
            success: false,
            error: 'Failed to analyze screenshot',
            extracted_text: null,
            parsed_data: null
        };
    }
}

function parseScreenshotText(text) {
    const cleanText = text.replace(/\s+/g, ' ').trim();
    
    const patterns = {
        stakes: [
            /(\d+(?:\.\d+)?)\s*u(?:nits?)?/gi,
            /stake[:\s]*\$?(\d+(?:\.\d+)?)/gi,
            /wager[:\s]*\$?(\d+(?:\.\d+)?)/gi,
            /bet[:\s]*\$?(\d+(?:\.\d+)?)/gi
        ],
        odds: [
            /([+-]\d{3,4})/g
        ],
        bet_types: [
            /\b(PARLAY|SGP|STRAIGHT|PROP|MONEYLINE|SPREAD|TOTAL|OVER|UNDER)\b/gi
        ],
        teams: [
            /([A-Z]{2,}(?:\s+[A-Z]{2,})*)\s+(?:vs?\.?\s+|@\s+)([A-Z]{2,}(?:\s+[A-Z]{2,})*)/gi,
            /([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)\s+(?:vs?\.?\s+|@\s+)([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)/gi
        ],
        leagues: [
            /\b(NFL|NBA|MLB|NHL|NCAA|EPL|UEFA|NCAAF|NCAAB|MLS|UFC)\b/gi
        ]
    };
    
    const results = {
        success: true,
        extracted_text: cleanText,
        parsed_data: {
            stakes: [],
            odds: [],
            bet_types: [],
            teams: [],
            leagues: []
        }
    };
    
    for (const [key, patternArray] of Object.entries(patterns)) {
        for (const pattern of patternArray) {
            let match;
            while ((match = pattern.exec(cleanText)) !== null) {
                if (key === 'stakes') {
                    results.parsed_data.stakes.push(parseFloat(match[1]));
                } else if (key === 'odds') {
                    results.parsed_data.odds.push(parseInt(match[1]));
                } else if (key === 'teams') {
                    results.parsed_data.teams.push([match[1].trim(), match[2].trim()]);
                } else {
                    results.parsed_data[key].push(match[1] || match[0]);
                }
            }
        }
    }
    
    for (const key of Object.keys(results.parsed_data)) {
        if (Array.isArray(results.parsed_data[key])) {
            results.parsed_data[key] = [...new Set(results.parsed_data[key])];
        }
    }
    
    return results;
}

function validateBetDetails(userInput, screenshotData) {
    const validation = {
        valid: true,
        warnings: [],
        matches: {},
        confidence: 0
    };
    
    if (!screenshotData.success) {
        validation.warnings.push('⚠️ Could not analyze screenshot - manual verification required');
        validation.confidence = 0;
        return validation;
    }
    
    const parsed = screenshotData.parsed_data;
    
    if (userInput.stake_units && parsed.stakes.length > 0) {
        const closestStake = parsed.stakes.find(stake => 
            Math.abs(stake - userInput.stake_units) < 0.01
        );
        
        if (closestStake) {
            validation.matches.stake = true;
            validation.confidence += 30;
        } else {
            validation.warnings.push(`⚠️ Stake mismatch: You entered ${userInput.stake_units}u, screenshot shows: ${parsed.stakes.join(', ')}`);
            validation.matches.stake = false;
        }
    }
    
    if (userInput.american_odds && parsed.odds.length > 0) {
        const closestOdds = parsed.odds.find(odds => 
            Math.abs(odds - userInput.american_odds) <= 5
        );
        
        if (closestOdds) {
            validation.matches.odds = true;
            validation.confidence += 30;
        } else {
            validation.warnings.push(`⚠️ Odds mismatch: You entered ${userInput.american_odds}, screenshot shows: ${parsed.odds.join(', ')}`);
            validation.matches.odds = false;
        }
    }
    
    if (userInput.bet_type && parsed.bet_types.length > 0) {
        const typeMatch = parsed.bet_types.some(type => 
            type.toUpperCase().includes(userInput.bet_type.toUpperCase()) ||
            userInput.bet_type.toUpperCase().includes(type.toUpperCase())
        );
        
        if (typeMatch) {
            validation.matches.bet_type = true;
            validation.confidence += 20;
        } else {
            validation.warnings.push(`⚠️ Bet type mismatch: You entered ${userInput.bet_type}, screenshot shows: ${parsed.bet_types.join(', ')}`);
            validation.matches.bet_type = false;
        }
    }
    
    if (userInput.teams && parsed.teams.length > 0) {
        const teamMatch = parsed.teams.some(teamPair => 
            userInput.teams.some(userTeam => 
                teamPair.some(screenshotTeam => 
                    screenshotTeam.toLowerCase().includes(userTeam.toLowerCase()) ||
                    userTeam.toLowerCase().includes(screenshotTeam.toLowerCase())
                )
            )
        );
        
        if (teamMatch) {
            validation.matches.teams = true;
            validation.confidence += 20;
        } else {
            validation.warnings.push(`⚠️ Team mismatch: You mentioned ${userInput.teams.join(' vs ')}, screenshot shows: ${parsed.teams.map(t => t.join(' vs ')).join(', ')}`);
            validation.matches.teams = false;
        }
    }
    
    const criticalMismatches = ['stake', 'odds'].filter(key => validation.matches[key] === false);
    if (criticalMismatches.length > 0) {
        validation.valid = false;
        validation.warnings.unshift('❌ Critical mismatches detected - bet may be invalid');
    } else if (validation.warnings.length > 2) {
        validation.valid = false;
        validation.warnings.unshift('⚠️ Multiple mismatches detected - requires manual review');
    }
    
    return validation;
}

function parseCaption(caption) {
    const stakeMatch = caption.match(/(\d+(?:\.\d+)?)\s*u\b/i);
    const oddsMatch = caption.match(/([+-]\d{3,4})\b/);
    const typeMatch = caption.match(/\b(PARLAY|SGP|STRAIGHT|PROP)\b/i);
    const teamMatch = caption.match(/\b([A-Z]{2,}(?:\s+[A-Z]{2,})*)\s+(?:vs?\.?\s+)?([A-Z]{2,}(?:\s+[A-Z]{2,})*)\b/i);
    const leagueMatch = caption.match(/\b(NFL|NBA|MLB|NHL|NCAA|EPL|UEFA|NCAAF|NCAAB)\b/i);
    
    return {
        stake_units: stakeMatch ? parseFloat(stakeMatch[1]) : null,
        american_odds: oddsMatch ? parseInt(oddsMatch[1]) : null,
        bet_type: typeMatch ? typeMatch[1].toUpperCase() : null,
        teams: teamMatch ? [teamMatch[1].trim(), teamMatch[2].trim()] : null,
        league: leagueMatch ? leagueMatch[1].toUpperCase() : null
    };
}

function calculateUnits(stake, odds, outcome, cashoutUnits = null) {
    if (outcome === 'PUSH' || outcome === 'VOID') return 0;
    if (outcome === 'LOSS') return -stake;
    if (outcome === 'CASHOUT' && cashoutUnits !== null) return cashoutUnits - stake;
    
    if (outcome === 'WIN') {
        if (odds > 0) {
            return stake * (odds / 100);
        } else {
            return stake * (100 / Math.abs(odds));
        }
    }
    
    return 0;
}

async function updateUserTotal(userId, username, unitsDelta) {
    const monthKey = getCurrentMonthKey();
    const totalKey = `totals:${monthKey}:${userId}`;
    
    const currentTotal = await db.get(totalKey) || {
        month_key: monthKey,
        user_id: userId,
        username: username,
        units_total: 100,
        updated_at: new Date().toISOString()
    };
    
    currentTotal.units_total += unitsDelta;
    currentTotal.updated_at = new Date().toISOString();
    
    await db.set(totalKey, currentTotal);
    return currentTotal.units_total;
}

async function getLeaderboard() {
    const monthKey = getCurrentMonthKey();
    const allTotals = await db.all();
    
    const leaderboard = allTotals
        .filter(entry => entry.id.startsWith(`totals:${monthKey}:`))
        .map(entry => entry.value)
        .filter(entry => entry && entry.units_total !== undefined)
        .sort((a, b) => b.units_total - a.units_total)
        .slice(0, 10);
    
    return leaderboard;
}

async function updateLeaderboardEmbed(channel) {
    const leaderboard = await getLeaderboard();
    const monthName = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    
    const embed = new EmbedBuilder()
        .setTitle(`📊 BOOK IT — ${monthName} Leaderboard`)
        .setColor(0x00FF00)
        .setFooter({ 
            text: `Updated: ${new Date().toISOString().slice(0, 16)} UTC | Bot by AmirDev - fiverr.com/amirdev_78`,
            iconURL: client.user.displayAvatarURL()
        })
        .setTimestamp();

    if (leaderboard.length === 0) {
        embed.setDescription('🎯 No bets logged yet this month! Use `/logbet` to get started.');
    } else {
        const description = leaderboard.map((user, index) => {
            const rank = index + 1;
            const emoji = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `${rank}.`;
            const units = user.units_total >= 100 ? `+${(user.units_total - 100).toFixed(2)}u` : `${(user.units_total - 100).toFixed(2)}u`;
            return `${emoji} <@${user.user_id}> — **${units}**`;
        }).join('\n');
        
        embed.setDescription(description);
    }

    try {
        const messages = await channel.messages.fetch({ limit: 50 });
        const existingMessage = messages.find(msg => 
            msg.author.id === client.user.id && 
            msg.embeds.length > 0 && 
            msg.embeds[0].title?.includes('BOOK IT — ')
        );

        if (existingMessage) {
            await existingMessage.edit({ embeds: [embed] });
        } else {
            await channel.send({ embeds: [embed] });
        }
    } catch (error) {
        console.error('Error updating leaderboard:', error);
        await channel.send({ embeds: [embed] });
    }
}

async function getGameScores(sport, daysFrom = 1) {
    try {
        const response = await axios.get(`${SPORTS_API_BASE_URL}/sports/${sport}/scores`, {
            params: {
                apiKey: SPORTS_API_KEY,
                daysFrom: daysFrom
            }
        });
        return response.data;
    } catch (error) {
        console.error('Error fetching game scores:', error);
        return [];
    }
}

async function findMatchingGame(bet) {
    if (!bet.teams || bet.teams.length !== 2 || !bet.league) {
        return null;
    }

    const sportMapping = {
        'NFL': 'americanfootball_nfl',
        'NBA': 'basketball_nba',
        'MLB': 'baseball_mlb',
        'NHL': 'icehockey_nhl',
        'NCAAF': 'americanfootball_ncaaf',
        'NCAAB': 'basketball_ncaab',
        'EPL': 'soccer_epl'
    };

    const sportKey = sportMapping[bet.league];
    if (!sportKey) return null;

    const scores = await getGameScores(sportKey, 3);
    
    for (const game of scores) {
        if (game.completed) {
            const homeTeam = game.home_team.toLowerCase();
            const awayTeam = game.away_team.toLowerCase();
            const betTeams = bet.teams.map(team => team.toLowerCase());
            
            if ((betTeams.includes(homeTeam) || betTeams.some(bt => homeTeam.includes(bt))) &&
                (betTeams.includes(awayTeam) || betTeams.some(bt => awayTeam.includes(bt)))) {
                return game;
            }
        }
    }
    
    return null;
}

async function autoGradeBet(bet, game) {
    if (!game.scores || game.scores.length < 2) return null;
    
    const homeScore = game.scores.find(score => score.name === game.home_team)?.score;
    const awayScore = game.scores.find(score => score.name === game.away_team)?.score;
    
    if (homeScore === undefined || awayScore === undefined) return null;
    
    let outcome = null;
    
    if (homeScore > awayScore) {
        outcome = bet.teams.some(team => 
            team.toLowerCase().includes(game.home_team.toLowerCase()) || 
            game.home_team.toLowerCase().includes(team.toLowerCase())
        ) ? 'WIN' : 'LOSS';
    } else if (awayScore > homeScore) {
        outcome = bet.teams.some(team => 
            team.toLowerCase().includes(game.away_team.toLowerCase()) || 
            game.away_team.toLowerCase().includes(team.toLowerCase())
        ) ? 'WIN' : 'LOSS';
    } else {
        outcome = 'PUSH';
    }
    
    return outcome;
}

const commands = [
    new SlashCommandBuilder()
        .setName('logbet')
        .setDescription('📝 Log a new bet with screenshot')
        .addAttachmentOption(option =>
            option.setName('screenshot')
                .setDescription('Screenshot of your bet slip')
                .setRequired(true))
        .addStringOption(option =>
            option.setName('caption')
                .setDescription('Bet details (e.g., "2u @ +336" or "1u -120 straight")')
                .setRequired(true)),

    new SlashCommandBuilder()
        .setName('grade')
        .setDescription('⚖️ Grade a pending bet (Moderators only)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .addStringOption(option =>
            option.setName('bet_id')
                .setDescription('ID of the bet to grade')
                .setRequired(true))
        .addStringOption(option =>
            option.setName('result')
                .setDescription('Outcome of the bet')
                .setRequired(true)
                .addChoices(
                    { name: 'WIN ✅', value: 'WIN' },
                    { name: 'LOSS ❌', value: 'LOSS' },
                    { name: 'PUSH 🤝', value: 'PUSH' },
                    { name: 'VOID 🚫', value: 'VOID' },
                    { name: 'CASHOUT 💰', value: 'CASHOUT' }
                ))
        .addNumberOption(option =>
            option.setName('cashout_units')
                .setDescription('Units returned for cashout (only for CASHOUT result)')
                .setRequired(false)),

    new SlashCommandBuilder()
        .setName('leaderboard')
        .setDescription('🏆 View or refresh the leaderboard'),

    new SlashCommandBuilder()
        .setName('myunits')
        .setDescription('💰 Check your current units and stats'),

    new SlashCommandBuilder()
        .setName('ping')
        .setDescription('🏓 Check bot health and latency'),

    new SlashCommandBuilder()
        .setName('pendingbets')
        .setDescription('⏳ View your pending bets'),

    new SlashCommandBuilder()
        .setName('bethistory')
        .setDescription('📊 View your betting history')
        .addIntegerOption(option =>
            option.setName('limit')
                .setDescription('Number of recent bets to show (1-20)')
                .setMinValue(1)
                .setMaxValue(20)
                .setRequired(false)),

    new SlashCommandBuilder()
        .setName('flaggedbets')
        .setDescription('🚩 View flagged bets requiring review (Moderators only)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),

    new SlashCommandBuilder()
        .setName('analyzescreenshot')
        .setDescription('🔍 Re-analyze a bet screenshot (Moderators only)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .addStringOption(option =>
            option.setName('bet_id')
                .setDescription('ID of the bet to re-analyze')
                .setRequired(true))
];

function checkRateLimit(userId) {
    const now = Date.now();
    const lastUsed = userCooldowns.get(userId) || 0;
    const cooldownTime = (config.RATE_LIMIT_SECONDS || 10) * 1000;
    
    if (now - lastUsed < cooldownTime) {
        return false;
    }
    
    userCooldowns.set(userId, now);
    return true;
}

async function performMonthlyReset() {
    console.log('📅 Performing monthly reset...');
    
    const currentMonthKey = getCurrentMonthKey();
    const allTotals = await db.all();
    
    const currentTotals = allTotals.filter(entry => entry.id.startsWith(`totals:${currentMonthKey}:`));
    
    if (currentTotals.length > 0) {
        const historyKey = `history:${currentMonthKey}`;
        await db.set(historyKey, {
            month_key: currentMonthKey,
            totals: currentTotals.map(entry => entry.value),
            finalized_at: new Date().toISOString()
        });
        
        console.log(`📊 Archived ${currentTotals.length} user totals for ${currentMonthKey}`);
    }
    
    const newMonthKey = getCurrentMonthKey();
    for (const entry of currentTotals) {
        const userId = entry.value.user_id;
        const username = entry.value.username;
        
        await db.set(`totals:${newMonthKey}:${userId}`, {
            month_key: newMonthKey,
            user_id: userId,
            username: username,
            units_total: 100,
            updated_at: new Date().toISOString()
        });
    }
    
    console.log('✅ Monthly reset completed');
}

client.once('ready', async () => {
    console.log(`🚀 Book IT Bot is online as ${client.user.tag}!`);
    console.log(`📊 Monitoring ${client.guilds.cache.size} servers`);
    console.log(`💻 Built by AmirDev - https://www.fiverr.com/amirdev_78`);
    
    client.user.setActivity('📊 Sports Betting Competition', { type: 'WATCHING' });

    const rest = new REST().setToken(config.DISCORD_TOKEN);
    
    try {
        console.log('🔄 Registering slash commands...');
        await rest.put(
            Routes.applicationCommands(client.user.id),
            { body: commands }
        );
        console.log('✅ Successfully registered slash commands!');
    } catch (error) {
        console.error('❌ Error registering commands:', error);
    }

    setInterval(checkMonthlyReset, 60000);
    setInterval(checkAutoGrading, 10 * 60 * 1000);
});

async function checkMonthlyReset() {
    const now = new Date();
    if (now.getUTCDate() === 1 && now.getUTCHours() === 0 && now.getUTCMinutes() === 0) {
        await performMonthlyReset();
    }
}

client.on('interactionCreate', async interaction => {
    if (!interaction.isChatInputCommand()) return;

    const { commandName } = interaction;

    try {
        switch (commandName) {
            case 'logbet':
                await handleLogBet(interaction);
                break;
            case 'grade':
                await handleGrade(interaction);
                break;
            case 'leaderboard':
                await handleLeaderboard(interaction);
                break;
            case 'myunits':
                await handleMyUnits(interaction);
                break;
            case 'ping':
                await handlePing(interaction);
                break;
            case 'pendingbets':
                await handlePendingBets(interaction);
                break;
            case 'bethistory':
                await handleBetHistory(interaction);
                break;
            case 'flaggedbets':
                await handleFlaggedBets(interaction);
                break;
            case 'analyzescreenshot':
                await handleAnalyzeScreenshot(interaction);
                break;
        }
    } catch (error) {
        console.error(`Error handling ${commandName}:`, error);
        
        const errorEmbed = new EmbedBuilder()
            .setTitle('❌ Error')
            .setDescription('An error occurred while processing your command. Please try again.')
            .setColor(0xFF0000)
            .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' });

        if (interaction.deferred || interaction.replied) {
            await interaction.editReply({ embeds: [errorEmbed] });
        } else {
            await interaction.reply({ embeds: [errorEmbed], ephemeral: true });
        }
    }
});

async function handleLogBet(interaction) {
    const { user } = interaction;
    
    if (!checkRateLimit(user.id)) {
        const embed = new EmbedBuilder()
            .setTitle('⏱️ Rate Limited')
            .setDescription('Please wait 10 seconds between bet submissions.')
            .setColor(0xFF6B35)
            .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' });
        
        return interaction.reply({ embeds: [embed], ephemeral: true });
    }
    
    await interaction.deferReply();
    
    const screenshot = interaction.options.getAttachment('screenshot');
    const caption = interaction.options.getString('caption');
    
    if (!screenshot.contentType?.startsWith('image/')) {
        const embed = new EmbedBuilder()
            .setTitle('❌ Invalid File')
            .setDescription('Please upload a valid image file for your bet screenshot.')
            .setColor(0xFF0000)
            .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' });
        
        return interaction.editReply({ embeds: [embed] });
    }
    
    const betId = uuidv4().slice(0, 8).toUpperCase();
    const monthKey = getCurrentMonthKey();
    const parsed = parseCaption(caption);
    
    console.log('🔍 Starting screenshot analysis...');
    const screenshotAnalysis = await analyzeScreenshot(screenshot.url);
    const validation = validateBetDetails(parsed, screenshotAnalysis);
    
    const bet = {
        bet_id: betId,
        user_id: user.id,
        username: user.username,
        submitted_at: new Date().toISOString(),
        screenshot_url: screenshot.url,
        caption_raw: caption,
        stake_units: parsed.stake_units,
        american_odds: parsed.american_odds,
        bet_type: parsed.bet_type,
        teams: parsed.teams,
        league: parsed.league,
        status: validation.valid ? 'PENDING' : 'FLAGGED',
        outcome: null,
        cashout_units: null,
        units_delta: null,
        graded_at: null,
        month_key: monthKey,
        event_key: null,
        screenshot_analysis: screenshotAnalysis,
        validation_result: validation,
        confidence_score: validation.confidence
    };
    
    await db.set(`bets:${betId}`, bet);
    
    let embedColor = 0x00FF00;
    if (!validation.valid) {
        embedColor = 0xFF6B35;
    } else if (validation.warnings.length > 0) {
        embedColor = 0xFFFF00;
    }
    
    const embed = new EmbedBuilder()
        .setTitle(validation.valid ? '✅ Bet Logged Successfully!' : '⚠️ Bet Flagged for Review')
        .setDescription(validation.valid ? 
            'Your bet has been recorded and is pending grading.' : 
            'Your bet has been flagged for manual review due to validation issues.')
        .addFields([
            { name: '🆔 Bet ID', value: `\`${betId}\``, inline: true },
            { name: '💰 Parsed Stake', value: parsed.stake_units ? `${parsed.stake_units}u` : 'Not detected', inline: true },
            { name: '📊 Parsed Odds', value: parsed.american_odds ? `${parsed.american_odds > 0 ? '+' : ''}${parsed.american_odds}` : 'Not detected', inline: true },
            { name: '🎯 Bet Type', value: parsed.bet_type || 'Not specified', inline: true },
            { name: '🏈 League', value: parsed.league || 'Not detected', inline: true },
            { name: '👥 Teams', value: parsed.teams ? parsed.teams.join(' vs ') : 'Not detected', inline: true },
            { name: '🔍 Confidence Score', value: `${validation.confidence}%`, inline: true },
            { name: '📝 Caption', value: `\`${caption}\``, inline: false }
        ])
        .setColor(embedColor)
        .setThumbnail(screenshot.url)
        .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' })
        .setTimestamp();
    
    if (validation.warnings.length > 0) {
        embed.addFields([
            { name: '⚠️ Validation Warnings', value: validation.warnings.join('\n'), inline: false }
        ]);
    }
    
    if (screenshotAnalysis.success && screenshotAnalysis.parsed_data) {
        const analysisData = screenshotAnalysis.parsed_data;
        let analysisText = '';
        
        if (analysisData.stakes.length > 0) {
            analysisText += `Stakes: ${analysisData.stakes.join(', ')}u\n`;
        }
        if (analysisData.odds.length > 0) {
            analysisText += `Odds: ${analysisData.odds.join(', ')}\n`;
        }
        if (analysisData.bet_types.length > 0) {
            analysisText += `Types: ${analysisData.bet_types.join(', ')}\n`;
        }
        if (analysisData.teams.length > 0) {
            analysisText += `Teams: ${analysisData.teams.map(t => t.join(' vs ')).join(', ')}\n`;
        }
        
        if (analysisText) {
            embed.addFields([
                { name: '🔍 Screenshot Analysis', value: analysisText.trim() || 'No clear data detected', inline: false }
            ]);
        }
    }
    
    await interaction.editReply({ embeds: [embed] });
    
    if (!validation.valid && config.MOD_CHANNEL_ID) {
        const modChannel = interaction.guild.channels.cache.get(config.MOD_CHANNEL_ID);
        if (modChannel) {
            const modEmbed = new EmbedBuilder()
                .setTitle('🚩 Bet Flagged for Review')
                .setDescription(`<@${user.id}> submitted a bet that failed validation.`)
                .addFields([
                    { name: 'Bet ID', value: `\`${betId}\``, inline: true },
                    { name: 'User', value: `<@${user.id}>`, inline: true },
                    { name: 'Confidence', value: `${validation.confidence}%`, inline: true },
                    { name: 'Issues', value: validation.warnings.join('\n'), inline: false },
                    { name: 'Caption', value: `\`${caption}\``, inline: false }
                ])
                .setColor(0xFF0000)
                .setThumbnail(screenshot.url)
                .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' })
                .setTimestamp();
            
            await modChannel.send({ embeds: [modEmbed] });
        }
    }
}

async function handleGrade(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageMessages) && 
        (!config.MOD_ROLE_ID || !interaction.member.roles.cache.has(config.MOD_ROLE_ID))) {
        const embed = new EmbedBuilder()
            .setTitle('🚫 Access Denied')
            .setDescription('Only moderators can grade bets.')
            .setColor(0xFF0000)
            .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' });
        
        return interaction.reply({ embeds: [embed], ephemeral: true });
    }
    
    await interaction.deferReply();
    
    const betId = interaction.options.getString('bet_id').toUpperCase();
    const result = interaction.options.getString('result');
    const cashoutUnits = interaction.options.getNumber('cashout_units');
    
    const bet = await db.get(`bets:${betId}`);
    if (!bet) {
        const embed = new EmbedBuilder()
            .setTitle('❌ Bet Not Found')
            .setDescription(`No bet found with ID: \`${betId}\``)
            .setColor(0xFF0000)
            .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' });
        
        return interaction.editReply({ embeds: [embed] });
    }
    
    if (bet.status === 'FINAL') {
        const embed = new EmbedBuilder()
            .setTitle('⚠️ Already Graded')
            .setDescription('This bet has already been graded and finalized.')
            .setColor(0xFF6B35)
            .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' });
        
        return interaction.editReply({ embeds: [embed] });
    }
    
    if (result === 'CASHOUT' && cashoutUnits === null) {
        const embed = new EmbedBuilder()
            .setTitle('❌ Missing Cashout Units')
            .setDescription('Please specify the cashout units for CASHOUT result.')
            .setColor(0xFF0000)
            .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' });
        
        return interaction.editReply({ embeds: [embed] });
    }
    
    let unitsDelta = 0;
    if (bet.stake_units) {
        unitsDelta = calculateUnits(bet.stake_units, bet.american_odds, result, cashoutUnits);
    }
    
    bet.status = 'FINAL';
    bet.outcome = result;
    bet.cashout_units = cashoutUnits;
    bet.units_delta = parseFloat(unitsDelta.toFixed(2));
    bet.graded_at = new Date().toISOString();
    bet.graded_by = interaction.user.id;
    
    await db.set(`bets:${betId}`, bet);
    
    const newTotal = await updateUserTotal(bet.user_id, bet.username, unitsDelta);
    
    const resultEmojis = {
        'WIN': '✅',
        'LOSS': '❌',
        'PUSH': '🤝',
        'VOID': '🚫',
        'CASHOUT': '💰'
    };
    
    const modEmbed = new EmbedBuilder()
        .setTitle('⚖️ Bet Graded Successfully')
        .setDescription(`${resultEmojis[result]} **${result}** - ${unitsDelta >= 0 ? '+' : ''}${unitsDelta.toFixed(2)}u for <@${bet.user_id}>`)
        .addFields([
            { name: '🆔 Bet ID', value: `\`${betId}\``, inline: true },
            { name: '💰 Units Change', value: `${unitsDelta >= 0 ? '+' : ''}${unitsDelta.toFixed(2)}u`, inline: true },
            { name: '📊 New Total', value: `${(newTotal - 100) >= 0 ? '+' : ''}${(newTotal - 100).toFixed(2)}u`, inline: true }
        ])
        .setColor(result === 'WIN' ? 0x00FF00 : result === 'LOSS' ? 0xFF0000 : 0xFFFF00)
        .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' })
        .setTimestamp();
    
    await interaction.editReply({ embeds: [modEmbed] });
    
    if (config.GRADED_BETS_CHANNEL_ID) {
        const gradedChannel = interaction.guild.channels.cache.get(config.GRADED_BETS_CHANNEL_ID);
        if (gradedChannel) {
            const gradedEmbed = new EmbedBuilder()
                .setTitle('📊 Bet Graded')
                .setDescription(`<@${bet.user_id}> — ${bet.caption_raw} → ${resultEmojis[result]} **${result}** (${unitsDelta >= 0 ? '+' : ''}${unitsDelta.toFixed(2)}u)`)
                .setColor(result === 'WIN' ? 0x00FF00 : result === 'LOSS' ? 0xFF0000 : 0xFFFF00)
                .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' })
                .setTimestamp();
            
            await gradedChannel.send({ embeds: [gradedEmbed] });
        }
    }
    
    if (config.LEADERBOARD_CHANNEL_ID) {
        const leaderboardChannel = interaction.guild.channels.cache.get(config.LEADERBOARD_CHANNEL_ID);
        if (leaderboardChannel) {
            await updateLeaderboardEmbed(leaderboardChannel);
        }
    }
}

async function handleLeaderboard(interaction) {
    await interaction.deferReply();
    
    const leaderboard = await getLeaderboard();
    const monthName = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    
    const embed = new EmbedBuilder()
        .setTitle(`🏆 BOOK IT — ${monthName} Leaderboard`)
        .setColor(0x00FF00)
        .setFooter({ 
            text: `Bot by AmirDev - fiverr.com/amirdev_78`,
            iconURL: client.user.displayAvatarURL()
        })
        .setTimestamp();

    if (leaderboard.length === 0) {
        embed.setDescription('🎯 No bets logged yet this month! Use `/logbet` to get started.');
    } else {
        const description = leaderboard.map((user, index) => {
            const rank = index + 1;
            const emoji = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `${rank}.`;
            const units = user.units_total >= 100 ? `+${(user.units_total - 100).toFixed(2)}u` : `${(user.units_total - 100).toFixed(2)}u`;
            return `${emoji} <@${user.user_id}> — **${units}**`;
        }).join('\n');
        
        embed.setDescription(description);
    }
    
    const userRank = leaderboard.findIndex(u => u.user_id === interaction.user.id) + 1;
    if (userRank > 10 && userRank > 0) {
        const userEntry = leaderboard[userRank - 1];
        const units = userEntry.units_total >= 100 ? `+${(userEntry.units_total - 100).toFixed(2)}u` : `${(userEntry.units_total - 100).toFixed(2)}u`;
        embed.addFields([
            { name: '🔍 Your Rank', value: `${userRank}. You — **${units}**`, inline: false }
        ]);
    }
    
    await interaction.editReply({ embeds: [embed] });
    
    if (config.LEADERBOARD_CHANNEL_ID && interaction.channelId === config.LEADERBOARD_CHANNEL_ID) {
        await updateLeaderboardEmbed(interaction.channel);
    }
}

async function handleMyUnits(interaction) {
    await interaction.deferReply({ ephemeral: true });
    
    const monthKey = getCurrentMonthKey();
    const userTotal = await db.get(`totals:${monthKey}:${interaction.user.id}`);
    
    if (!userTotal) {
        const embed = new EmbedBuilder()
            .setTitle('💰 Your Stats')
            .setDescription('You haven\'t logged any bets this month yet!')
            .addFields([
                { name: '🏦 Starting Bankroll', value: '100.00u', inline: true },
                { name: '📊 Current Units', value: '100.00u', inline: true },
                { name: '📈 Profit/Loss', value: '±0.00u', inline: true }
            ])
            .setColor(0x0099FF)
            .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' })
            .setTimestamp();
        
        return interaction.editReply({ embeds: [embed] });
    }
    
    const allBets = await db.all();
    const userBets = allBets
        .filter(entry => entry.id.startsWith('bets:'))
        .map(entry => entry.value)
        .filter(bet => bet && bet.user_id === interaction.user.id && bet.month_key === monthKey);
    
    const wins = userBets.filter(bet => bet.outcome === 'WIN').length;
    const losses = userBets.filter(bet => bet.outcome === 'LOSS').length;
    const pushes = userBets.filter(bet => bet.outcome === 'PUSH' || bet.outcome === 'VOID').length;
    const pending = userBets.filter(bet => bet.status === 'PENDING').length;
    
    const profitLoss = userTotal.units_total - 100;
    
    const embed = new EmbedBuilder()
        .setTitle('💰 Your Stats')
        .addFields([
            { name: '🏦 Starting Bankroll', value: '100.00u', inline: true },
            { name: '📊 Current Units', value: `${userTotal.units_total.toFixed(2)}u`, inline: true },
            { name: '📈 Profit/Loss', value: `${profitLoss >= 0 ? '+' : ''}${profitLoss.toFixed(2)}u`, inline: true },
            { name: '📋 Record (W-L-P)', value: `${wins}-${losses}-${pushes}`, inline: true },
            { name: '⏳ Pending Bets', value: pending.toString(), inline: true },
            { name: '🎯 Total Bets', value: userBets.length.toString(), inline: true }
        ])
        .setColor(profitLoss >= 0 ? 0x00FF00 : 0xFF0000)
        .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' })
        .setTimestamp();
    
    await interaction.editReply({ embeds: [embed] });
}

async function handlePendingBets(interaction) {
    await interaction.deferReply({ ephemeral: true });
    
    const allBets = await db.all();
    const userPendingBets = allBets
        .filter(entry => entry.id.startsWith('bets:'))
        .map(entry => entry.value)
        .filter(bet => bet && bet.user_id === interaction.user.id && bet.status === 'PENDING')
        .sort((a, b) => new Date(b.submitted_at) - new Date(a.submitted_at))
        .slice(0, 10);
    
    const embed = new EmbedBuilder()
        .setTitle('⏳ Your Pending Bets')
        .setColor(0xFFFF00)
        .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' })
        .setTimestamp();
    
    if (userPendingBets.length === 0) {
        embed.setDescription('No pending bets found.');
    } else {
        const description = userPendingBets.map(bet => {
            const date = new Date(bet.submitted_at).toLocaleDateString();
            return `**${bet.bet_id}** - ${bet.caption_raw}\n*Submitted: ${date}*`;
        }).join('\n\n');
        
        embed.setDescription(description);
    }
    
    await interaction.editReply({ embeds: [embed] });
}

async function handleBetHistory(interaction) {
    await interaction.deferReply({ ephemeral: true });
    
    const limit = interaction.options.getInteger('limit') || 10;
    
    const allBets = await db.all();
    const userBets = allBets
        .filter(entry => entry.id.startsWith('bets:'))
        .map(entry => entry.value)
        .filter(bet => bet && bet.user_id === interaction.user.id)
        .sort((a, b) => new Date(b.submitted_at) - new Date(a.submitted_at))
        .slice(0, limit);
    
    const embed = new EmbedBuilder()
        .setTitle('📊 Your Bet History')
        .setColor(0x0099FF)
        .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' })
        .setTimestamp();
    
    if (userBets.length === 0) {
        embed.setDescription('No bet history found.');
    } else {
        const description = userBets.map(bet => {
            const resultEmojis = {
                'WIN': '✅',
                'LOSS': '❌',
                'PUSH': '🤝',
                'VOID': '🚫',
                'CASHOUT': '💰'
            };
            
            const statusText = bet.status === 'PENDING' ? '⏳ PENDING' : 
                              bet.status === 'FLAGGED' ? '🚩 FLAGGED' :
                              `${resultEmojis[bet.outcome]} ${bet.outcome}`;
            const unitsText = bet.units_delta !== null ? 
                             `(${bet.units_delta >= 0 ? '+' : ''}${bet.units_delta.toFixed(2)}u)` : '';
            
            return `**${bet.bet_id}** ${statusText} ${unitsText}\n${bet.caption_raw}`;
        }).join('\n\n');
        
        embed.setDescription(description);
    }
    
    await interaction.editReply({ embeds: [embed] });
}

async function handleFlaggedBets(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageMessages) && 
        (!config.MOD_ROLE_ID || !interaction.member.roles.cache.has(config.MOD_ROLE_ID))) {
        const embed = new EmbedBuilder()
            .setTitle('🚫 Access Denied')
            .setDescription('Only moderators can view flagged bets.')
            .setColor(0xFF0000)
            .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' });
        
        return interaction.reply({ embeds: [embed], ephemeral: true });
    }
    
    await interaction.deferReply({ ephemeral: true });
    
    const allBets = await db.all();
    const flaggedBets = allBets
        .filter(entry => entry.id.startsWith('bets:'))
        .map(entry => entry.value)
        .filter(bet => bet && bet.status === 'FLAGGED')
        .sort((a, b) => new Date(b.submitted_at) - new Date(a.submitted_at))
        .slice(0, 10);
    
    const embed = new EmbedBuilder()
        .setTitle('🚩 Flagged Bets Requiring Review')
        .setColor(0xFF6B35)
        .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' })
        .setTimestamp();
    
    if (flaggedBets.length === 0) {
        embed.setDescription('No flagged bets found.');
    } else {
        const description = flaggedBets.map(bet => {
            const date = new Date(bet.submitted_at).toLocaleDateString();
            const confidence = bet.confidence_score || 0;
            return `**${bet.bet_id}** - <@${bet.user_id}> (${confidence}% confidence)\n${bet.caption_raw}\n*Submitted: ${date}*`;
        }).join('\n\n');
        
        embed.setDescription(description);
        embed.addFields([
            { name: 'Actions', value: 'Use `/analyzescreenshot` to re-analyze or `/grade` to manually grade', inline: false }
        ]);
    }
    
    await interaction.editReply({ embeds: [embed] });
}

async function handleAnalyzeScreenshot(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageMessages) && 
        (!config.MOD_ROLE_ID || !interaction.member.roles.cache.has(config.MOD_ROLE_ID))) {
        const embed = new EmbedBuilder()
            .setTitle('🚫 Access Denied')
            .setDescription('Only moderators can re-analyze screenshots.')
            .setColor(0xFF0000)
            .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' });
        
        return interaction.reply({ embeds: [embed], ephemeral: true });
    }
    
    await interaction.deferReply({ ephemeral: true });
    
    const betId = interaction.options.getString('bet_id').toUpperCase();
    
    const bet = await db.get(`bets:${betId}`);
    if (!bet) {
        const embed = new EmbedBuilder()
            .setTitle('❌ Bet Not Found')
            .setDescription(`No bet found with ID: \`${betId}\``)
            .setColor(0xFF0000)
            .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' });
        
        return interaction.editReply({ embeds: [embed] });
    }
    
    const screenshotAnalysis = await analyzeScreenshot(bet.screenshot_url);
    const parsed = parseCaption(bet.caption_raw);
    const validation = validateBetDetails(parsed, screenshotAnalysis);
    
    bet.screenshot_analysis = screenshotAnalysis;
    bet.validation_result = validation;
    bet.confidence_score = validation.confidence;
    bet.status = validation.valid ? 'PENDING' : 'FLAGGED';
    bet.re_analyzed_at = new Date().toISOString();
    bet.re_analyzed_by = interaction.user.id;
    
    await db.set(`bets:${betId}`, bet);
    
    const embed = new EmbedBuilder()
        .setTitle('🔍 Screenshot Re-Analysis Complete')
        .setDescription(`Bet ${betId} has been re-analyzed.`)
        .addFields([
            { name: 'Status', value: validation.valid ? '✅ Valid' : '🚩 Flagged', inline: true },
            { name: 'Confidence Score', value: `${validation.confidence}%`, inline: true },
            { name: 'User', value: `<@${bet.user_id}>`, inline: true }
        ])
        .setColor(validation.valid ? 0x00FF00 : 0xFF6B35)
        .setThumbnail(bet.screenshot_url)
        .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' })
        .setTimestamp();
    
    if (validation.warnings.length > 0) {
        embed.addFields([
            { name: '⚠️ Issues Found', value: validation.warnings.join('\n'), inline: false }
        ]);
    }
    
    if (screenshotAnalysis.success && screenshotAnalysis.parsed_data) {
        const analysisData = screenshotAnalysis.parsed_data;
        let analysisText = '';
        
        if (analysisData.stakes.length > 0) {
            analysisText += `Stakes: ${analysisData.stakes.join(', ')}u\n`;
        }
        if (analysisData.odds.length > 0) {
            analysisText += `Odds: ${analysisData.odds.join(', ')}\n`;
        }
        if (analysisData.bet_types.length > 0) {
            analysisText += `Types: ${analysisData.bet_types.join(', ')}\n`;
        }
        if (analysisData.teams.length > 0) {
            analysisText += `Teams: ${analysisData.teams.map(t => t.join(' vs ')).join(', ')}\n`;
        }
        
        if (analysisText) {
            embed.addFields([
                { name: '📊 Analysis Results', value: analysisText.trim() || 'No clear data detected', inline: false }
            ]);
        }
    }
    
    await interaction.editReply({ embeds: [embed] });
}

async function handlePing(interaction) {
    const start = Date.now();
    
    await interaction.deferReply();
    
    const ping = Date.now() - start;
    const apiPing = Math.round(client.ws.ping);
    
    const embed = new EmbedBuilder()
        .setTitle('🏓 Pong!')
        .addFields([
            { name: '⚡ Response Time', value: `${ping}ms`, inline: true },
            { name: '💗 WebSocket Ping', value: `${apiPing}ms`, inline: true },
            { name: '🟢 Status', value: 'Online', inline: true },
            { name: '📈 Uptime', value: `${Math.floor(process.uptime() / 3600)}h ${Math.floor((process.uptime() % 3600) / 60)}m`, inline: true },
            { name: '🧠 Memory Usage', value: `${Math.round(process.memoryUsage().heapUsed / 1024 / 1024)}MB`, inline: true },
            { name: '👨‍💻 Developer', value: '[AmirDev](https://www.fiverr.com/amirdev_78)', inline: true }
        ])
        .setColor(0x00FF00)
        .setFooter({ text: 'Bot by AmirDev - fiverr.com/amirdev_78' })
        .setTimestamp();
    
    await interaction.editReply({ embeds: [embed] });
}

async function checkAutoGrading() {
    console.log('🔍 Checking for auto-gradeable bets...');
    
    const allBets = await db.all();
    const pendingBets = allBets
        .filter(entry => entry.id.startsWith('bets:'))
        .map(entry => entry.value)
        .filter(bet => bet && bet.status === 'PENDING' && bet.stake_units && bet.american_odds);
    
    for (const bet of pendingBets) {
        try {
            console.log(`📊 Checking bet ${bet.bet_id} for auto-grading...`);
            
            const game = await findMatchingGame(bet);
            if (game) {
                const outcome = await autoGradeBet(bet, game);
                if (outcome) {
                    console.log(`⚡ Auto-grading bet ${bet.bet_id}: ${outcome}`);
                    
                    const unitsDelta = calculateUnits(bet.stake_units, bet.american_odds, outcome);
                    
                    bet.status = 'FINAL';
                    bet.outcome = outcome;
                    bet.units_delta = parseFloat(unitsDelta.toFixed(2));
                    bet.graded_at = new Date().toISOString();
                    bet.auto_graded = true;
                    
                    await db.set(`bets:${bet.bet_id}`, bet);
                    await updateUserTotal(bet.user_id, bet.username, unitsDelta);
                    
                    console.log(`✅ Auto-graded bet ${bet.bet_id}: ${outcome} (${unitsDelta >= 0 ? '+' : ''}${unitsDelta.toFixed(2)}u)`);
                }
            }
        } catch (error) {
            console.error(`Error auto-grading bet ${bet.bet_id}:`, error);
        }
    }
}

client.on('error', console.error);
client.on('warn', console.warn);

process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception:', err);
    process.exit(1);
});

client.login(config.DISCORD_TOKEN);