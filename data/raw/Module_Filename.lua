-- <pre>
local Filename = {}
local lib = require('Module:A')
 
function Filename.ability(frame)
    local args; if frame.args == nil then args = lib.arguments(frame) else args = lib.arguments(frame.args) end
    return handleArgs(args, mw.text.trim(encode(
        formatnil('%s %s.png', args['ability'] or args[1], args['variant'] or args[2])
    or
        formatnil('%s.png', args['ability'] or args[1])
    or
        'Placeholder.svg')))
end

function Filename.buff(frame)
    local args; if frame.args == nil then args = lib.arguments(frame) else args = lib.arguments(frame.args) end
    return handleArgs(args, mw.text.trim(encode(
        formatnil('%s buff %s.png', args['buff'] or args[1], args['variant'] or args[2])
    or
        formatnil('%s buff.png', args['buff'] or args[1])
    or
        'Placeholder.svg')))
end

-- function Filename.hero(frame)
--     local args; if frame.args == nil then args = lib.arguments(frame) else args = lib.arguments(frame.args) end
--     return handleArgs(args, mw.text.trim(encode(
--         formatnil('%s %sSquare %s.png', args['hero'] or args[1], string.gsub(args['skin'] or args[2] or 'Original', ' ', ''), args['variant'] or args[3])
--     or
--         formatnil('%s %sSquare.png', args['hero'] or args[1], string.gsub(args['skin'] or args[2] or 'Original', ' ', ''))
--     or
--         'ChampionSquare.png')))
-- end

function Filename.painted(frame)
    local args; if frame.args == nil then args = lib.arguments(frame) else args = lib.arguments(frame.args) end
    return handleArgs(args, mw.text.trim(encode(
        formatnil('%s %s (%s) %s.png', args['hero'] or args[1], string.gsub(args['skin'] or args[2] or 'Original', ' ', ''), args['painted'] or args[3], args['variant'] or args[4])
    or
        formatnil('%s %s (%s).png', args['hero'] or args[1], string.gsub(args['skin'] or args[2] or 'Original', ' ', ''), args['painted'] or args[3])
    or
        'Placeholder.svg')))
end

function Filename.item(frame)
    local args; if frame.args == nil then args = lib.arguments(frame) else args = lib.arguments(frame.args) end
    if (args['enchantment']) then
        result = handleArgs(args, mw.text.trim(encode(
            formatnil('%s (%s) item %s.png', args['item'] or args[1], args['enchantment'] or args[2], args['variant'] or args[3])
        or
            formatnil('%s (%s) item.png', args['item'] or args[1], args['enchantment'] or args[2])
        or
            'Placeholder.svg')))
    else
        result = handleArgs(args, mw.text.trim(encode(
            formatnil('%s item %s.png', args['item'] or args[1], args['variant'] or args[2])
        or
            formatnil('%s item.png', args['item'] or args[1])
        or
            'Placeholder.svg')))
    end
    return result
end

function Filename.skin(frame)
    local args; if frame.args == nil then args = lib.arguments(frame) else args = lib.arguments(frame.args) end
    return handleArgs(args, mw.text.trim(encode(
        formatnil('%s %sSkin %s.jpg', args['hero'] or args[1], string.gsub(args['skin'] or args[2] or 'Original', ' ', ''), args['variant'] or args[3])
    or
        formatnil('%s %sSkin.jpg', args['hero'] or args[1], string.gsub(args['skin'] or args[2] or 'Original', ' ', ''))
    or
        'Hero Skin.jpg')))
end

function Filename.spell(frame)
    local args; if frame.args == nil then args = lib.arguments(frame) else args = lib.arguments(frame.args) end
    return handleArgs(args, mw.text.trim(encode(
        formatnil('%s %s.png', args['spell'] or args[1], args['variant'] or args[2])
    or
        formatnil('%s.png', args['spell'] or args[1])
    or
        'Placeholder.svg')))
end

-- Helper functions
function Filename.encode(frame)
    return mw.text.trim(encode(frame.args[1]))
end

function encode(text)
    if text == nil then return nil end
    text = mw.ustring.gsub(text, ':', '-')
    text = mw.ustring.gsub(text, '/', '')
    return text
end

function handleArgs(args, filename)
    local result = filename
    if args['prefix'] then filename = args['prefix'] .. filename end
    if args['suffix'] then filename = filename .. args['suffix'] end
    if args['parse'] then filename = mw.getCurrentFrame():preprocess(filename) end
    return result
end

function formatnil(text, ...)
    if select("#", ...) == 0 then return text end
    for i=1, select("#", ...) do
        if select(i, ...) == nil then return nil end
    end
    return mw.ustring.format(text, ...)
end
 
return Filename
-- </pre>
-- [[Category:Lua]]