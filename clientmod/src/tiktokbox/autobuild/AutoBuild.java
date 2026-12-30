// Java, clientmod/src/tiktokbox/autobuild/AutoBuild.java, Fabric client companion mod (MC 1.20.4, Baritone 1.10.4)
// Reads commands from <gameDir>/tiktokbox_autobuild.cmd written by the bridge and writes state to
// <gameDir>/tiktokbox_autobuild.status. Protocol:
//   BUILD <token> <blockId> <minX> <minY> <minZ> <maxX> <maxY> <maxZ>
//   CANCEL [<token>]
// Build plan: Baritone builds the box layer by layer bottom-up (buildInLayers, layerOrder=false).
// When a layer is complete except for the block under the player's feet, the mod cancels pathing,
// looks straight down and holds JUMP + CLICK_RIGHT (vanilla pillar jump) for exactly one block,
// then restarts the builder for the next layer.
package tiktokbox.autobuild;

import baritone.api.BaritoneAPI;
import baritone.api.IBaritone;
import baritone.api.Settings;
import baritone.api.schematic.FillSchematic;
import baritone.api.utils.BetterBlockPos;
import baritone.api.utils.BlockOptionalMeta;
import baritone.api.utils.BlockUtils;
import baritone.api.utils.Rotation;
import baritone.api.utils.input.Input;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.class_1661;
import net.minecraft.class_1792;
import net.minecraft.class_1799;
import net.minecraft.class_1935;
import net.minecraft.class_2338;
import net.minecraft.class_2561;
import net.minecraft.class_2680;
import net.minecraft.class_310;
import net.minecraft.class_638;
import net.minecraft.class_746;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;

public final class AutoBuild {
    private static final int POLL_INTERVAL_TICKS = 5;
    private static final int SCAN_INTERVAL_TICKS = 10;
    private static final int STATUS_INTERVAL_TICKS = 10;
    private static final int STALL_NOPROGRESS_TICKS = 60;
    private static final int STALL_STILL_TICKS = 40;
    private static final int MIN_BUILD_TICKS_BEFORE_STALL = 40;
    private static final int PILLAR_TIMEOUT_TICKS = 120;
    private static final float PILLAR_PITCH = 90.0F;

    private static AutoBuild instance;

    private final Path cmdFile;
    private final Path statusFile;
    private IBaritone baritone;
    private boolean settingsApplied = false;

    private String lastCmdRaw = "";
    private boolean pendingBuild = false;
    private String mode = "idle";
    private String token = "";
    private String message = "";
    private boolean hasBox = false;
    private String blockId = "minecraft:white_wool";
    private int minX;
    private int minY;
    private int minZ;
    private int maxX;
    private int maxY;
    private int maxZ;
    private BlockOptionalMeta bom;

    private int air = 0;
    private int lastAir = -1;
    private int tickCounter = 0;
    private int ticksSinceStart = 0;
    private int noProgressTicks = 0;
    private int stillTicks = 0;
    private double lastX = 0.0;
    private double lastY = 0.0;
    private double lastZ = 0.0;
    private boolean hasLastPos = false;
    private int pillarTicks = 0;
    private int pillarCellX = 0;
    private int pillarCellY = 0;
    private int pillarCellZ = 0;
    private double pillarTargetY = 0.0;
    private boolean statusDirty = true;

    private AutoBuild() {
        Path gameDir = FabricLoader.getInstance().getGameDir();
        this.cmdFile = gameDir.resolve("tiktokbox_autobuild.cmd");
        this.statusFile = gameDir.resolve("tiktokbox_autobuild.status");
    }

    public static synchronized void onTick(class_310 mc) {
        if (instance == null) {
            instance = new AutoBuild();
        }
        try {
            instance.tick(mc);
        } catch (Throwable error) {
            instance.mode = "error";
            StackTraceElement[] frames = error.getStackTrace();
            String where = frames.length > 0 ? frames[0].toString() : "unknown";
            instance.message = "exception:" + error.getClass().getSimpleName() + "@" + where;
            error.printStackTrace();
            instance.safeWriteStatus(null);
        }
    }

    private void tick(class_310 mc) {
        tickCounter++;
        if (mc == null) {
            return;
        }
        if (tickCounter % POLL_INTERVAL_TICKS == 0) {
            pollCommand();
        }
        class_746 player = mc.field_1724;
        class_638 world = mc.field_1687;
        if (player == null || world == null) {
            if (pendingBuild && !"waiting".equals(mode)) {
                mode = "waiting";
                message = "player_offline";
                statusDirty = true;
            }
            if (tickCounter % STATUS_INTERVAL_TICKS == 0) {
                safeWriteStatus(null);
            }
            return;
        }
        ensureBaritone();
        if ("building".equals(mode)) {
            tickBuilding(player, world);
        } else if ("pillar".equals(mode)) {
            tickPillar(player, world);
        }
        if (tickCounter % STATUS_INTERVAL_TICKS == 0) {
            safeWriteStatus(player);
        }
    }

    private void ensureBaritone() {
        if (baritone == null) {
            baritone = BaritoneAPI.getProvider().getPrimaryBaritone();
        }
        if (!settingsApplied) {
            applySettings();
            settingsApplied = true;
        }
    }

    private void applySettings() {
        Settings s = BaritoneAPI.getSettings();
        s.logger.value = (class_2561 text) -> { };
        s.toaster.value = (class_2561 title, class_2561 text) -> { };
        s.chatDebug.value = false;
        s.chatControl.value = false;
        s.chatControlAnyway.value = false;
        s.logAsToast.value = false;
        s.desktopNotifications.value = false;
        s.notificationOnBuildFinished.value = false;
        s.notificationOnPathComplete.value = false;
        s.notificationOnFarmFail.value = false;
        s.notificationOnExploreFinished.value = false;
        s.notificationOnMineFail.value = false;
        s.renderPath.value = false;
        s.renderGoal.value = false;
        s.renderSelection.value = false;
        s.renderSelectionBoxes.value = false;
        s.renderSelectionCorners.value = false;
        s.allowBreak.value = false;
        s.allowInventory.value = true;
        s.buildInLayers.value = true;
        s.layerOrder.value = false;
        s.layerHeight.value = 1;
        s.startAtLayer.value = 0;
        s.skipFailedLayers.value = false;
        s.buildOnlySelection.value = false;
        s.schematicOrientationX.value = false;
        s.schematicOrientationY.value = false;
        s.schematicOrientationZ.value = false;
        s.randomLooking.value = 0.01D;
    }

    private void pollCommand() {
        String raw;
        try {
            if (!Files.isRegularFile(cmdFile)) {
                return;
            }
            raw = Files.readString(cmdFile, StandardCharsets.UTF_8).trim();
        } catch (Exception error) {
            return;
        }
        if (raw.isEmpty() || raw.equals(lastCmdRaw)) {
            return;
        }
        String[] parts = raw.split("\\s+");
        if ("CANCEL".equals(parts[0])) {
            lastCmdRaw = raw;
            pendingBuild = false;
            token = parts.length > 1 ? parts[1] : "";
            cancelAll();
            mode = "idle";
            message = "cancelled";
            hasBox = false;
            statusDirty = true;
            return;
        }
        if (!"BUILD".equals(parts[0]) || parts.length < 9) {
            lastCmdRaw = raw;
            return;
        }
        String newToken = parts[1];
        String newBlock = parts[2];
        int nx1;
        int ny1;
        int nz1;
        int nx2;
        int ny2;
        int nz2;
        try {
            nx1 = Integer.parseInt(parts[3]);
            ny1 = Integer.parseInt(parts[4]);
            nz1 = Integer.parseInt(parts[5]);
            nx2 = Integer.parseInt(parts[6]);
            ny2 = Integer.parseInt(parts[7]);
            nz2 = Integer.parseInt(parts[8]);
        } catch (NumberFormatException error) {
            lastCmdRaw = raw;
            mode = "error";
            message = "bad_command";
            statusDirty = true;
            return;
        }
        class_310 mc = class_310.method_1551();
        if (mc == null || mc.field_1724 == null || mc.field_1687 == null) {
            // Keep the command pending until the player joins a world.
            pendingBuild = true;
            mode = "waiting";
            message = "player_offline";
            token = newToken;
            statusDirty = true;
            return;
        }
        lastCmdRaw = raw;
        pendingBuild = false;
        token = newToken;
        blockId = newBlock;
        minX = Math.min(nx1, nx2);
        minY = Math.min(ny1, ny2);
        minZ = Math.min(nz1, nz2);
        maxX = Math.max(nx1, nx2);
        maxY = Math.max(ny1, ny2);
        maxZ = Math.max(nz1, nz2);
        startRound(mc.field_1724, mc.field_1687);
    }

    private void startRound(class_746 player, class_638 world) {
        cancelAll();
        primeBlockDrops(blockId);
        bom = new BlockOptionalMeta(blockId);
        hasBox = true;
        air = countAir(world);
        lastAir = air;
        ticksSinceStart = 0;
        noProgressTicks = 0;
        stillTicks = 0;
        hasLastPos = false;
        statusDirty = true;
        if (air <= 0) {
            mode = "done";
            message = "already_full";
            safeWriteStatus(player);
            return;
        }
        if (!selectWool(player)) {
            mode = "error";
            message = "no_wool_in_hotbar";
            safeWriteStatus(player);
            return;
        }
        startBuilder();
        mode = "building";
        message = "started";
        safeWriteStatus(player);
    }

    // Baritone 1.10.4 builds a LootDataManager through a server-only reflection hack when it resolves block
    // drops for BlockOptionalMeta. On a Fabric client that reload crashes inside the resource-conditions
    // mixin (NPE in SimpleReloadableResourceManager.createReload), which kills every BUILD command.
    // Seeding BlockOptionalMeta.drops with the target block and its item short-circuits the loot lookup.
    // The builder matches block states and the hotbar check matches the item hash, so the entry must be real.
    @SuppressWarnings("unchecked")
    private static void primeBlockDrops(String selector) {
        try {
            java.lang.reflect.Field dropsField = BlockOptionalMeta.class.getDeclaredField("drops");
            dropsField.setAccessible(true);
            Object raw = dropsField.get(null);
            if (!(raw instanceof java.util.Map)) {
                return;
            }
            Object block = BlockUtils.stringToBlockRequired(selector);
            class_1792 item = ((class_1935) (Object) block).method_8389();
            if (block == null || item == null) {
                return;
            }
            ((java.util.Map<Object, Object>) raw).putIfAbsent(block, java.util.List.of(item));
        } catch (Throwable ignored) {
            // Fall through to Baritone's own lookup; status will surface the error if it fails.
        }
    }

    private void startBuilder() {
        baritone.getPathingBehavior().cancelEverything();
        baritone.getInputOverrideHandler().clearAllKeys();
        int sx = maxX - minX + 1;
        int sy = maxY - minY + 1;
        int sz = maxZ - minZ + 1;
        FillSchematic schematic = new FillSchematic(sx, sy, sz, bom);
        baritone.getBuilderProcess().build("tiktokbox", schematic, new BetterBlockPos(minX, minY, minZ));
    }

    private void tickBuilding(class_746 player, class_638 world) {
        ticksSinceStart++;
        noProgressTicks++;
        if (tickCounter % SCAN_INTERVAL_TICKS == 0) {
            int current = countAir(world);
            if (current < lastAir) {
                noProgressTicks = 0;
            }
            air = current;
            lastAir = current;
            if (current <= 0) {
                finishDone(player, world);
                return;
            }
        }
        double x = player.method_23317();
        double y = player.method_23318();
        double z = player.method_23321();
        if (hasLastPos && Math.abs(x - lastX) < 0.02 && Math.abs(y - lastY) < 0.02 && Math.abs(z - lastZ) < 0.02) {
            stillTicks++;
        } else {
            stillTicks = 0;
        }
        lastX = x;
        lastY = y;
        lastZ = z;
        hasLastPos = true;
        if (ticksSinceStart > MIN_BUILD_TICKS_BEFORE_STALL
                && noProgressTicks > STALL_NOPROGRESS_TICKS
                && stillTicks > STALL_STILL_TICKS) {
            tryStartPillar(player, world, x, y, z);
        }
    }

    private void tryStartPillar(class_746 player, class_638 world, double x, double y, double z) {
        int bx = (int) Math.floor(x);
        int by = (int) Math.floor(y + 0.001);
        int bz = (int) Math.floor(z);
        boolean insideFootprint = bx >= minX && bx <= maxX && bz >= minZ && bz <= maxZ;
        if (!insideFootprint) {
            // The player is not standing in the box footprint (for example on top of the box):
            // restart the builder if it stalled, nothing to pillar here.
            if (noProgressTicks > STALL_NOPROGRESS_TICKS * 2) {
                startBuilder();
                ticksSinceStart = 0;
                noProgressTicks = 0;
                stillTicks = 0;
                hasLastPos = false;
                message = "restarted";
                statusDirty = true;
            }
            return;
        }
        if (by < minY || by > maxY) {
            return;
        }
        if (!player.method_24828()) {
            return;
        }
        if (!isAirAt(world, bx, by, bz)) {
            // The block at the player's feet is already built; nothing to pillar.
            return;
        }
        if (!isAirAt(world, bx, by + 1, bz)) {
            message = "head_blocked";
            return;
        }
        class_2680 below = world.method_8320(new class_2338(bx, by - 1, bz));
        if (below == null || below.method_26215()) {
            return;
        }
        if (!selectWool(player)) {
            clearInputs();
            baritone.getPathingBehavior().cancelEverything();
            mode = "error";
            message = "no_wool_in_hotbar";
            statusDirty = true;
            return;
        }
        baritone.getPathingBehavior().cancelEverything();
        clearInputs();
        pillarCellX = bx;
        pillarCellY = by;
        pillarCellZ = bz;
        pillarTargetY = by + 1.0D;
        pillarTicks = 0;
        mode = "pillar";
        message = "pillar_up";
        statusDirty = true;
    }

    private void tickPillar(class_746 player, class_638 world) {
        pillarTicks++;
        double feetY = player.method_23318();
        boolean landed = player.method_24828()
                && feetY >= pillarTargetY - 0.01D
                && !isAirAt(world, pillarCellX, pillarCellY, pillarCellZ);
        if (landed) {
            clearInputs();
            int current = countAir(world);
            air = current;
            lastAir = current;
            if (current <= 0) {
                finishDone(player, world);
                return;
            }
            startBuilder();
            mode = "building";
            message = "layer_up";
            ticksSinceStart = 0;
            noProgressTicks = 0;
            stillTicks = 0;
            hasLastPos = false;
            statusDirty = true;
            safeWriteStatus(player);
            return;
        }
        if (pillarTicks > PILLAR_TIMEOUT_TICKS) {
            clearInputs();
            startBuilder();
            mode = "building";
            message = "pillar_timeout";
            ticksSinceStart = 0;
            noProgressTicks = 0;
            stillTicks = 0;
            hasLastPos = false;
            statusDirty = true;
            return;
        }
        if (pillarTicks % 10 == 1 && !selectWool(player)) {
            clearInputs();
            baritone.getPathingBehavior().cancelEverything();
            mode = "error";
            message = "no_wool_in_hotbar";
            statusDirty = true;
            return;
        }
        baritone.getLookBehavior().updateTarget(new Rotation(player.method_36454(), PILLAR_PITCH), true);
        baritone.getInputOverrideHandler().setInputForceState(Input.JUMP, true);
        baritone.getInputOverrideHandler().setInputForceState(Input.CLICK_RIGHT, true);
    }

    private void finishDone(class_746 player, class_638 world) {
        cancelAll();
        mode = "done";
        message = "built";
        air = 0;
        lastAir = 0;
        statusDirty = true;
        safeWriteStatus(player);
    }

    private void cancelAll() {
        if (baritone != null) {
            try {
                baritone.getPathingBehavior().cancelEverything();
            } catch (Throwable ignored) {
                // Baritone may not be ready yet.
            }
            try {
                baritone.getInputOverrideHandler().clearAllKeys();
            } catch (Throwable ignored) {
                // Input override handler unavailable.
            }
        }
        statusDirty = true;
    }

    private void clearInputs() {
        if (baritone != null) {
            try {
                baritone.getInputOverrideHandler().clearAllKeys();
            } catch (Throwable ignored) {
                // Input override handler unavailable.
            }
        }
    }

    private boolean selectWool(class_746 player) {
        if (bom == null) {
            return false;
        }
        class_1661 inventory = player.method_31548();
        if (inventory == null) {
            return false;
        }
        for (int slot = 0; slot < 9; slot++) {
            class_1799 stack = inventory.method_5438(slot);
            if (stack != null && !stack.method_7960() && bom.matches(stack)) {
                inventory.field_7545 = slot;
                return true;
            }
        }
        return false;
    }

    private boolean isAirAt(class_638 world, int x, int y, int z) {
        class_2680 state = world.method_8320(new class_2338(x, y, z));
        return state == null || state.method_26215();
    }

    private int countAir(class_638 world) {
        int count = 0;
        for (int x = minX; x <= maxX; x++) {
            for (int y = minY; y <= maxY; y++) {
                for (int z = minZ; z <= maxZ; z++) {
                    if (isAirAt(world, x, y, z)) {
                        count++;
                    }
                }
            }
        }
        return count;
    }

    private void safeWriteStatus(class_746 player) {
        try {
            writeStatus(player);
        } catch (Exception ignored) {
            // Never crash the client because of a status write.
        }
    }

    private void writeStatus(class_746 player) {
        StringBuilder sb = new StringBuilder();
        sb.append("state=").append(mode);
        sb.append(";phase=").append("pillar".equals(mode) ? "pillar" : ("building".equals(mode) ? "building" : ("done".equals(mode) ? "done" : "idle")));
        sb.append(";token=").append(token);
        sb.append(";air=").append(air);
        sb.append(";total=").append(hasBox ? (maxX - minX + 1) * (maxY - minY + 1) * (maxZ - minZ + 1) : 0);
        sb.append(";msg=").append(message);
        if (player != null) {
            sb.append(";x=").append(Math.round(player.method_23317() * 10.0) / 10.0);
            sb.append(";y=").append(Math.round(player.method_23318() * 10.0) / 10.0);
            sb.append(";z=").append(Math.round(player.method_23321() * 10.0) / 10.0);
        }
        sb.append(";ts=").append(System.currentTimeMillis()).append('\n');
        try {
            Path tmp = statusFile.resolveSibling("tiktokbox_autobuild.status.tmp");
            Files.writeString(tmp, sb.toString(), StandardCharsets.UTF_8);
            try {
                Files.move(tmp, statusFile, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (Exception atomicError) {
                Files.move(tmp, statusFile, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (Exception ignored) {
            // Status file is advisory only.
        }
        statusDirty = false;
    }
}
