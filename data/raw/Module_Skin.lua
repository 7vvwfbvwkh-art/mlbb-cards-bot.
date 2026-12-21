local p = {}
local skinData  = mw.loadData('Module:Skin/data')
local File      = require('Module:File')
local lib       = require('Module:Feature')
local builder   = require("Module:SimpleHTMLBuilder")
local fontAdj   = require("Module:FontAdj")
local heroData  = mw.loadData('Module:Hero/data')
local dateCalc  = require('Module:Datecalc')

-- Function to get skin data
function p.skinData(frame)
	local heroName, parent, child, child2, grandchild, grandchild2 = frame.args[1], frame.args[2], frame.args[3], frame.args[4], frame.args[5], frame.args[6]

	local data = skinData
	if heroName then data = data[heroName] end
	if parent then data = data and data[parent] end
	if child then data = data and data[child] end
	if child2 then data = data and data[child2] end
	if grandchild then data = data and data[grandchild] end
	if grandchild2 then data = data and data[grandchild2] end

	return data or ''
end

-- Helper: render a skin
local function getSkin(data)
    local skinType = data[1]
    local skin = data[2]

    local skinID   = skin.id
    local skinName = skin.name
    local release  = skin.release or ""
    local tier     = skin.tier or ""
    local tag      = skin.tag or ""
    local avail    = skin.availability or ""
    local price    = skin.price or {}

    local lang = mw.language.new("en")
    local currentFrame = mw.getCurrentFrame()

    if avail ~= "Upcoming" and not mw.ustring.match(release, "XX") then
        release = lang:formatDate("d-M-Y", release)
    end

    -- Adjust font size
    skinName = fontAdj.fontSize({args = {skinName}})

    -- Helper to format price
    local function formatPrice()
        local result = {}

        if avail == "Available" then
            if price.bp and price.bp ~= "" then
                table.insert(result, currentFrame:expandTemplate{ title = "BP", args = { price.bp .. " or " } })
            end
            if price.dm and price.dm ~= "" then
                table.insert(result, currentFrame:expandTemplate{ title = "DM", args = { price.dm } })
            end
            if price.ticket and price.ticket ~= "" then
                table.insert(result, currentFrame:expandTemplate{ title = "Ticket", args = { price.ticket } })
            end
            if price.hf and price.hf ~= "" then
                table.insert(result, currentFrame:expandTemplate{ title = "HFragment", args = { price.hf .. " or " } })
            end
            if price.lg and price.lg ~= "" then
                table.insert(result, currentFrame:expandTemplate{ title = "Lucky Gem", args = { price.lg } })
            end
            if price.mc and price.mc ~= "" then
                table.insert(result, currentFrame:expandTemplate{ title = "Magic Core", args = { price.mc } })
            end
            if price.tc and price.tc ~= "" then
                table.insert(result, currentFrame:expandTemplate{ title = "TC", args = { price.tc } })
            end
        elseif avail == "Limited" then
            if price.other and price.other ~= "" then
                table.insert(result, price.other)
            else
                table.insert(result, "Limited-time Event")
            end
        end

        return result
    end

    -- Build HTML
    local html = {}
    table.insert(html, '<div class="skin-box" style="display:inline-block; margin: 1em 0.3em; width: 150px; vertical-align: top;">')

    -- Skin image box
    table.insert(html, '<div class="skin-box-start" style="position: relative; width: 150px; height: 244px; text-align:center;">')
    table.insert(html, '<div class="skin-box-gradient" style="position:absolute; bottom: 0; width:100%; height:60%; background: linear-gradient(#00000000, #000000b5); z-index: 1;"></div>')

    local imageFile = (skinType == "sacred-statue") and "Tower" or "Hero"
    if tier ~= "" then
        table.insert(html, '<div class="skin-box-border" style="position: absolute; top: -23.4px; left: 3px; z-index: 2;"><div class="skin-box-border-mobile">[[File:Skin border (' .. tier .. ').png|170px|link=]]</div></div>')
    end

    table.insert(html, '<div class="skin-box-image" style="width: 150px; height: 244px; z-index: 0; position: relative; overflow:hidden;">[[File:' .. imageFile .. skinID .. '-portrait.png|150px|link=]]</div>')

    if tag ~= "" then
        local tagTemplate = currentFrame:expandTemplate{ title = "Skin tag", args = { tag } }
        table.insert(html, '<div class="skin-box-tag" style="position: absolute; width: 100%; top: 0; right: 0; text-align: right; margin-top: 4px; z-index: 3;">' .. tagTemplate .. '</div>')
    end

    table.insert(html, '<div class="skin-box-name" style="position: absolute; width:100%; bottom: 0.2em; text-align: center; white-space: nowrap; text-shadow: 1px 1px 2px rgba(0, 0, 0, 0.7); z-index: 4;">' .. skinName .. '</div>')
    table.insert(html, '</div>') -- close skin-box-start

    -- Fixed-height price box BELOW skin
    local priceString = table.concat(formatPrice())
    table.insert(html, '<div class="skin-box-price" style="text-align: center; font-size: 85%; padding: 4px;">' .. priceString .. '</div>')

    table.insert(html, '</div>') -- close outer skin-box

    return table.concat(html)
end

-- Hero skin gallery function
function p.skinPage(frame)
    local args = lib.frameArguments(frame)

    args[1] = args['hero'] or args[1] or mw.title.getCurrentTitle().rootText
    args['hero'] = lib.validateName(args[1])
    
    if skinData[args['hero']] == nil then
        return userError("Hero ''" .. args['hero'] .. "'' does not exist in Module:Skin/data", "LuaError")
    end

    local lang = mw.language.new("en")
    local currentFrame = mw.getCurrentFrame()
    local output = ""

    local t = skinData[args['hero']]["skins"] or {}

    -- Ordered skin list
    local skinKeys = {}
    for k in pairs(t) do
        table.insert(skinKeys, k)
    end
    table.sort(skinKeys, function(a, b)
        return tonumber(a) < tonumber(b)
    end)
    
    local skinSection = {}
    for _, k in ipairs(skinKeys) do
        local skinDataEntry = t[k]
        if not (skinDataEntry.availability == "Upcoming" and skinDataEntry.release and mw.ustring.find(skinDataEntry.release, "XX")) then
            table.insert(skinSection, {"skins", skinDataEntry})
        end
    end

    -- Painted skins
    local paintedSection = {}
    local paintedSkins = skinData[args['hero']]["painted-skins"] or {}
    local paintedKeys = {}
    for k in pairs(paintedSkins) do
        table.insert(paintedKeys, k)
    end
    table.sort(paintedKeys, function(a, b)
        local aid = tonumber(string.match(a, "^(%d+)")) or 0
        local bid = tonumber(string.match(b, "^(%d+)")) or 0
        return aid < bid or (aid == bid and a < b)
    end)
    for _, k in ipairs(paintedKeys) do
        local painted = paintedSkins[k]
        if not (painted.availability == "Upcoming" and painted.release and mw.ustring.find(painted.release, "XX")) then
            table.insert(paintedSection, {"painted-skins", painted})
        end
    end
    
    -- Sacred statues
    local statueSection = {}
    local statues = skinData[args['hero']]["sacred-statue"] or {}
    local statueKeys = {}
    for k in pairs(statues) do
        table.insert(statueKeys, k)
    end
    table.sort(statueKeys, function(a, b)
        return tonumber(a) < tonumber(b)
    end)
    for _, k in ipairs(statueKeys) do
        local statue = statues[k]
        if not (statue.availability == "Upcoming" and statue.release and mw.ustring.find(statue.release, "XX")) then
            table.insert(statueSection, {"sacred-statue", statue})
        end
    end

    -- Render sections
    local sections = {
        {skinSection, 'Skins'},
        {paintedSection, 'Painted skins'},
        {statueSection, 'Sacred statues'},
    }

    for _, section in ipairs(sections) do
        local data, title = section[1], section[2]
        if #data > 0 then
            output = output .. '<h2>' .. title .. '</h2>'
            for _, skinData in ipairs(data) do
                output = output .. getSkin(skinData)
            end
        end
    end

    -- Categories
    output = output .. '[[Category:Hero cosmetics]][[Category:'..args[1]..']]'
    
    return output
end

-- Load skins by category
function p.skinLoad(frame)
    local args = lib.frameArguments(frame)
    local skinType = args['type'] or 'skins'
    local filterTier = args['tier']
    local filterTag = args['tag']
    local filterAvail = args['availability']
    local sortBy = args['sort'] or 'id'
    local filterYear = args['year']

    local skinsToRender = {}

    -- Collect and filter matching skins
    for heroName, heroSkins in pairs(skinData) do
        local section = heroSkins[skinType]
        if section then
            local heroInfo = heroData[heroName]
            local heroNumber = heroInfo and tonumber(heroInfo.number)

            if heroNumber then
                for _, skin in pairs(section) do
                    if not (skin.availability == "Upcoming" and (not skin.release or mw.ustring.match(skin.release, "XX"))) then
                        local tierMatch = not filterTier or (skin.tier == filterTier)
                        local tagMatch = not filterTag or (skin.tag and skin.tag == filterTag)
                        local availMatch = not filterAvail or (skin.availability == filterAvail)
                        local yearMatch = true

                        if filterYear then
                            if skin.release and mw.ustring.find(skin.release, "^" .. filterYear .. "%-") then
                                yearMatch = true
                            else
                                yearMatch = false
                            end
                        end

                        if tierMatch and tagMatch and availMatch and yearMatch then
                            table.insert(skinsToRender, {
                                hero = heroName,
                                number = heroNumber,
                                type = skinType,
                                data = skin
                            })
                        end
                    end
                end
            end
        end
    end

    -- Sort by hero number, then by skin ID
    table.sort(skinsToRender, function(a, b)
        if a.number ~= b.number then
            return a.number < b.number
        end
        local aid = tonumber(a.data.id) or 0
        local bid = tonumber(b.data.id) or 0
        return aid < bid
    end)

    -- Build output
    if #skinsToRender == 0 then
        local filterText = ''
        if filterTier then filterText = filterText .. ' tier: ' .. filterTier end
        if filterTag then filterText = filterText .. ' tag: ' .. filterTag end
        if filterAvail then filterText = filterText .. ' availability: ' .. filterAvail end
        if filterYear then filterText = filterText .. ' year: ' .. filterYear end
        return string.format("No %s found with%s", skinType, filterText ~= '' and filterText or "out filters")
    end

    local output = {}
    for _, entry in ipairs(skinsToRender) do
        table.insert(output, getSkin({entry.type, entry.data}))
    end

    return table.concat(output)
end

-- Skin count
function p.skinCount(frame)
    local skinType = frame.args[1] or "skins"
    local tierCount = {
        Common = 0,
        Exceptional = 0,
        Deluxe = 0,
        Exquisite = 0,
        Grand = 0,
        Supreme = 0,
    }

    -- Loop through skinData instead of heroData
    for _, hero in pairs(skinData) do
        local skins = type(hero[skinType]) == "table" and hero[skinType] or {}
        for _, skin in pairs(skins) do
            local tier = skin.tier or ""
            if tierCount[tier] ~= nil then
                tierCount[tier] = tierCount[tier] + 1
            end
        end
    end

    local html = {}
    table.insert(html, '<table class="wikitable">')
    table.insert(html, '<tr><th>Tier</th><th>Available skins</th></tr>')

    local totalSkins = 0  -- Initialize total skins counter
    for _, tier in ipairs({ "Common", "Exceptional", "Deluxe", "Exquisite", "Grand", "Supreme" }) do
        table.insert(html, string.format('<tr><th>%s</th><td>%d</td></tr>', tier, tierCount[tier]))
        totalSkins = totalSkins + tierCount[tier]  -- Add to total skins count
    end

    -- Add total row
    table.insert(html, string.format('<tr><th>Total</th><td>%d</td></tr>', totalSkins))

    table.insert(html, '</table>')

    return table.concat(html, '\n')
end

-- Skin counter based on cost
function p.skinPriceCount(frame)
    -- Extract skin type argument or default to "skins"
    local skinType = frame.args[1] or "skins"
    
    -- Initialize a table to hold the price counts
    local priceCount = {
        ["269"] = 0,
        ["399"] = 0,
        ["599"] = 0,
        ["749"] = 0,
        ["899"] = 0,
        ["1080"] = 0,
        ["40"] = 0,
        ["200"] = 0,
        ["Limited"] = 0,  -- For counting limited skins
    }

    -- Loop through the hero data and count the prices
    for _, hero in pairs(skinData) do
        local skins = type(hero[skinType]) == "table" and hero[skinType] or {}
        
        -- Iterate through the skins of the current hero
        for _, skin in pairs(skins) do
            if skin.availability == "Available" then
                -- Check if the price is available and increment the count
                for priceType, priceValue in pairs(skin.price) do
                    if priceValue and priceCount[priceValue] then
                        priceCount[priceValue] = priceCount[priceValue] + 1
                    end
                end
            elseif skin.availability == "Limited" then
                -- Count the number of limited skins
                priceCount["Limited"] = priceCount["Limited"] + 1
            end
        end
    end

    -- Initialize a table to hold the HTML output
    local html = {}
    table.insert(html, '<table class="wikitable">')
    table.insert(html, '<tr><th>Skin cost</th><th>Available skins</th></tr>')

    -- Add the rows for price counts
    local function getTemplate(name, value)
        return frame:expandTemplate({ title = name, params = { value } })
    end

    -- Add the row for each price type
    for _, price in ipairs({ "269", "399", "599", "749", "899", "1080", "40", "200" }) do
        local priceLabel
        if price == "40" then
            -- Expanding the Lucky Gem template
            priceLabel = getTemplate("Lucky Gem", "40")
        elseif price == "200" then
            -- Expanding the Magic Core template
            priceLabel = getTemplate("Magic Core", "200")
        else
            -- Expanding the DM template
            priceLabel = getTemplate("DM", price)
        end
        -- Insert the row for the given price
        table.insert(html, string.format('<tr><th>%s</th><td>%d</td></tr>', priceLabel, priceCount[price]))
    end

    -- Add the row for limited skins count
    table.insert(html, string.format('<tr><th>Limited</th><td>%d</td></tr>', priceCount["Limited"]))

    table.insert(html, '</table>')

    -- Return the concatenated HTML output
    return table.concat(html, '\n')
end

-- Helper function to format skin icons
local function formatSkinIcons(skins, heroName)
    local icons = {}
    for _, skinID in ipairs(skins) do
        table.insert(icons, string.format('[[File:Hero%s-icon.png|20px|link=%s/Cosmetics]]', skinID, heroName))
    end
    return table.concat(icons, ' ')
end

-- Helper function to clean invalid dates (if format is wrong, return "N/A")
local function cleanDate(date)
    return date:match("%d%d%d%d%-%d%d%-%d%d") and date or "N/A"
end

-- Helper function to calculate the difference between two dates
local function calculateDaysDifference(date1, date2)
    -- Ensure both dates are in YYYY-MM-DD format
    local y1, m1, d1 = date1:match("(%d+)-(%d+)-(%d+)")
    local y2, m2, d2 = date2:match("(%d+)-(%d+)-(%d+)")

    if y1 and m1 and d1 and y2 and m2 and d2 then
        -- Convert to seconds since the epoch (Unix time)
        local t1 = os.time{year = y1, month = m1, day = d1}
        local t2 = os.time{year = y2, month = m2, day = d2}

        -- Return the difference in days
        local diffInSeconds = os.difftime(t2, t1)
        return math.floor(diffInSeconds / (60 * 60 * 24))  -- Convert from seconds to days
    else
        return "N/A"
    end
end

function p.skinListTable(frame)
    local heroList = {}

    -- Collect and sort heroes by number
    for heroName, heroInfo in pairs(heroData) do
        local number = tonumber(heroInfo.number)
        if number then
            table.insert(heroList, { name = heroName, number = number })
        end
    end
    table.sort(heroList, function(a, b) return a.number < b.number end)

    local result = {}
    table.insert(result, '{| class="article-table sortable" style="width:100%;"')
    table.insert(result, '! width="10%" | Hero')
    table.insert(result, '! width="35%" | Skins')
    table.insert(result, '! width="15%" | Painted skins')
    table.insert(result, '! width="5%" | Total of skins')
    table.insert(result, '! width="5%" | Total of painted skins')
    table.insert(result, '! width="15%" | Last skin released')
    table.insert(result, '! width="15%" | Days passed')

    local today = os.date('%Y-%m-%d')

    for _, hero in ipairs(heroList) do
        local heroName = hero.name
        local data = skinData[heroName]
        if data then
            local skins = data.skins or {}
            local paintedSkins = data['painted-skins'] or {}

            -- Collect skin IDs from skin["id"]
            local skinIDs, paintedIDs = {}, {}
            for _, skin in pairs(skins) do
                if skin.id then table.insert(skinIDs, skin.id) end
            end
            for _, skin in pairs(paintedSkins) do
                if skin.id then table.insert(paintedIDs, skin.id) end
            end

            -- Sort IDs
            table.sort(skinIDs, function(a, b) return tonumber(a) < tonumber(b) end)
            table.sort(paintedIDs, function(a, b)
                local aid = tonumber(string.match(a, "^(%d+)")) or 0
                local bid = tonumber(string.match(b, "^(%d+)")) or 0
                return aid < bid or (aid == bid and a < b)
            end)

            -- Format icons
            local skinIcons = formatSkinIcons(skinIDs, heroName)
            local paintedIcons = formatSkinIcons(paintedIDs, heroName)

            -- Count totals
            local totalSkins = #skinIDs
            local totalPainted = #paintedIDs

            -- Find latest skin release date
            local latestDate
            for _, skin in pairs(skins) do
                local d = skin.release
                if d and d ~= "" and (not latestDate or d > latestDate) then
                    latestDate = d
                end
            end
            for _, skin in pairs(paintedSkins) do
                local d = skin.release
                if d and d ~= "" and (not latestDate or d > latestDate) then
                    latestDate = d
                end
            end

            -- Clean and calculate date difference
            latestDate = cleanDate(latestDate)
            local daysPassed = latestDate ~= "N/A" and calculateDaysDifference(latestDate, today) or "N/A"

            -- Use {{hi}} template via expandTemplate
            local heroCell = frame:expandTemplate{ title = 'hi', args = { heroName, size = '20px' } }

            -- Add row to result
            table.insert(result, string.format('|-\n| %s || %s || %s || %d || %d || %s || %s',
                heroCell, skinIcons, paintedIcons, totalSkins, totalPainted, latestDate or 'N/A', daysPassed))
        end
    end

    table.insert(result, '|}')
    return table.concat(result, '\n')
end

-- Skin schedule
local function formatDate(y, m, d)
	local monthName = os.date("%B", os.time({year = y, month = m, day = 1}))
	d = (d == "XX") and "XX" or tostring(tonumber(d))
	return string.format("%s %s, %d", monthName, d, y)
end

local function formatIcon(skinId, heroName)
	return string.format("[[File:Hero%s-icon.png|50px|link=%s/Cosmetics]]", skinId, heroName)
end

function p.skinSchedule(frame)
	local currentDate = os.date("!*t")
	local now = os.time(currentDate)
	local schedule = {}

	for heroName, heroSkins in pairs(skinData) do
		local heroId = heroData[heroName] and heroData[heroName].id or "000"
		for skinType, group in pairs(heroSkins) do
			if skinType == "skins" or skinType == "painted-skins" then
				for key, skin in pairs(group) do
					local y, m, d = skin.release:match("^(%d+)%-(%w+)%-(%w+)$")

					-- Skip if month is "XX"
					if y and m and d and m ~= "XX" then
						local include = false
						local dateKey = skin.release

						-- if day is known, compare full date
						if d ~= "XX" then
							local releaseTime = os.time({year = tonumber(y), month = tonumber(m), day = tonumber(d)})
							if releaseTime > now then include = true end
						else
							-- if day is unknown, include if year and month is future
							local releaseTime = os.time({year = tonumber(y), month = tonumber(m), day = 1})
							if releaseTime + 86400*31 > now then include = true end -- approx month ahead
							dateKey = string.format("%04d-%02d-XX", y, m)
						end

						if include then
							local monthName = os.date("%B", os.time({year = tonumber(y), month = tonumber(m), day = 1}))
							schedule[monthName] = schedule[monthName] or {}
							schedule[monthName][dateKey] = schedule[monthName][dateKey] or {}
							table.insert(schedule[monthName][dateKey], {
								hero = heroName,
								heroId = heroId,
								skinName = skin.name,
								skinId = key,
								tag = skin.tag or "",
								dateText = formatDate(tonumber(y), tonumber(m), d),
								date = dateKey,
								icon = formatIcon(key, heroName),
							})
						end
					end
				end
			end
		end
	end

	-- Build wikitable
	local result = {}
	table.insert(result, '{|class="wikitable" style="width:100%;font-size:smaller; text-align:center;"')
	table.insert(result, '!rowspan="2" style="width:50px;"|Icon')
	table.insert(result, '!colspan="2"|Name')
	table.insert(result, '!rowspan="2"|Release Date')
	table.insert(result, '!rowspan="2"|Skin tag')
	table.insert(result, '|-')
	table.insert(result, '!Hero\n!Skin')

	local monthsSorted = {}
	for monthName in pairs(schedule) do table.insert(monthsSorted, monthName) end
	table.sort(monthsSorted, function(a, b)
		local mo = {January=1,February=2,March=3,April=4,May=5,June=6,July=7,August=8,September=9,October=10,November=11,December=12}
		return mo[a] < mo[b]
	end)

	for _, month in ipairs(monthsSorted) do
		table.insert(result, '|-\n!colspan="5"|' .. month)

		local dayGroups = schedule[month]
		local dayKeys = {}
		for d in pairs(dayGroups) do table.insert(dayKeys, d) end
		table.sort(dayKeys)

		for _, day in ipairs(dayKeys) do
			local group = dayGroups[day]
			local byHero = {}
			for _, item in ipairs(group) do
				local key = item.hero .. "|" .. item.date .. "|" .. item.tag
				byHero[key] = byHero[key] or {}
				table.insert(byHero[key], item)
			end

			for _, heroSkins in pairs(byHero) do
				local rowspan = #heroSkins
				for i, skin in ipairs(heroSkins) do
					local line = '|-\n'
					line = line .. '|' .. skin.icon .. '\n'
					if i == 1 then
						line = line .. string.format('|rowspan="%d"|[[%s/Cosmetics|%s]]\n', rowspan, skin.hero, skin.hero)
					end
					line = line .. '|' .. skin.skinName .. '\n'
					if i == 1 then
						line = line .. string.format('|rowspan="%d"|%s\n', rowspan, skin.dateText)
						local tagWikitext = tag ~= "" and frame:expandTemplate{ title = "Skin tag", args = { skin.tag } } or ""
						line = line .. string.format('|rowspan="%d"|%s\n', rowspan, tagWikitext)
					end
					table.insert(result, line)
				end
			end
		end
	end

	table.insert(result, '|}')
	return table.concat(result, '\n')
end

return p