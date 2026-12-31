// Java, clientmod/src/tiktokbox/autobuild/AutoBuild.java, Fabric client companion mod (MC 1.20.4, Baritone 1.10.4)
// Reads commands from <gameDir>/tiktokbox_autobuild.cmd written by the bridge and writes state to
// <gameDir>/tiktokbox_autobuild.status. Protocol:
//   BUILD <token> <blockId> <minX> <minY> <minZ> <maxX> <maxY> <maxZ>
//   CANCEL [<token>]
// Build plan: creative flight inside the box (bridge sets /gamemode creative before BUILD).
// The bot fills the lowest unfinished band bottom-up in serpentine rows, two vertical layers
// (Y and Y+1) per pass: each column is closed to the band height before the sweep moves on.
// Its hover point trails the current cell by a fixed offset along the row direction, so it glides
// smoothly down each row while the camera tracks the cell with only small changes; at row ends it
// turns around in a smooth U-turn. Flight holds the feet 2.0-2.3 blocks above the current band
// layer (the 1.8-2.5 safety window, 0.2 above the band top): an auto-lift forces Input.JUMP and an
// upward impulse whenever the vertical gap to the layer drops below 1.6 blocks or the feet are
// inside the placing block. The camera is an inertial spring-damper (yawVel/pitchVel, 6-9 deg/tick
// peak, 0.5-1.5 deg damped overshoot) and arcs through the center of each 2-4-cell mini-cluster.
// Placement stays at rightClickSpeed = 1 tick per click with short survey glances every 6-8 s.
// Crater blocks from explosions become the new lowest layer and are rebuilt first. All positions
// are clamped inside the box (Y never above maxY + 2.0).
package tiktokbox.autobuild;

import baritone.api.BaritoneAPI;
import baritone.api.IBaritone;
import baritone.api.Settings;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.class_1268;
import net.minecraft.class_1269;
import net.minecraft.class_1656;
import net.minecraft.class_1661;
import net.minecraft.class_1799;
import net.minecraft.class_2338;
import net.minecraft.class_2350;
import net.minecraft.class_243;
import net.minecraft.class_2561;
import net.minecraft.class_2680;
import net.minecraft.class_310;
import net.minecraft.class_3965;
import net.minecraft.class_638;
import net.minecraft.class_746;

import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Random;

public final class AutoBuild {
    private static final int POLL_INTERVAL_TICKS = 5;
    private static final int SCAN_INTERVAL_TICKS = 2;
    private static final int STATUS_INTERVAL_TICKS = 10;

    // Fast tempo: rightClickSpeed 1 tick; survey glances 2-4 ticks every 6-8 s.
    private static final int INITIAL_SURVEY_MIN_TICKS = 6;
    private static final int INITIAL_SURVEY_MAX_TICKS = 12;
    private static final int SURVEY_INTERVAL_MIN_TICKS = 120;
    private static final int SURVEY_INTERVAL_MAX_TICKS = 160;
    private static final int SURVEY_PAUSE_MIN_TICKS = 2;
    private static final int SURVEY_PAUSE_MAX_TICKS = 4;
    private static final int CLICK_BURST_MIN_TICKS = 12;
    private static final int CLICK_BURST_MAX_TICKS = 36;
    private static final int RIGHT_CLICK_SPEED_TICKS = 1;
    private static final int SWEEP_BAND_LAYERS = 2;
    private static final int CLICK_CONFIRM_TICKS = 3;
    private static final float CLICK_ALIGN_YAW_DEG = 8.0F;
    private static final float CLICK_ALIGN_PITCH_DEG = 8.0F;

    // Inertial camera: critically-tuned spring-damper per axis, 6-9 deg/tick peak, ~1 deg overshoot.
    private static final float CAMERA_MIN_TURN_SPEED = 6.0F;
    private static final float CAMERA_MAX_TURN_SPEED = 9.0F;
    private static final float CAMERA_STIFFNESS = 0.34F;
    private static final float CAMERA_DAMPING = 0.66F;
    private static final float CAMERA_MAX_ACCEL = 4.2F;
    private static final float CAMERA_SNAP_DEG = 0.05F;
    private static final float CAMERA_SNAP_VEL = 0.05F;
    private static final float CAMERA_TREMOR_DEG = 0.4F;
    private static final float TREMOR_SMOOTHING = 0.35F;
    private static final int CAMERA_CAP_REROLL_MIN_TICKS = 30;
    private static final int CAMERA_CAP_REROLL_MAX_TICKS = 70;
    private static final float EYE_HEIGHT = 1.62F;

    // Mini-cluster arc: adjacent cells in the current row are grouped in chunks of 2-4, and the
    // camera gaze arcs through the chunk center at mid-cluster (bezier-like pull 4t(1-t)).
    private static final int CLUSTER_MIN_CELLS = 2;
    private static final int CLUSTER_MAX_CELLS = 4;
    private static final double CLUSTER_ARC_PULL = 1.0D;

    // Smooth creative flight controller with safe-height auto-lift.
    private static final double REACH_LIMIT = 4.25D;
    private static final double HOVER_ABOVE_LAYER = 2.20D;
    private static final double HOVER_TOP_HOLD = 1.00D;
    private static final double HOVER_TOP_EXTRA = 2.00D;
    private static final double LIFT_TRIGGER_GAP = 1.60D;
    private static final double LIFT_IMPULSE = 0.06D;
    private static final double LIFT_MIN_CLIMB = 0.06D;
    private static final double LIFT_MAX_CLIMB = 0.18D;
    private static final double PLAYER_HALF_WIDTH = 0.29D;
    private static final double PLAYER_HEIGHT = 1.80D;
    private static final double BOX_MARGIN = 0.35D;
    private static final double FLY_MAX_SPEED = 0.28D;
    private static final double FLY_APPROACH_GAIN = 0.30D;
    private static final double FLY_ACCEL = 0.034D;
    private static final double FLY_BRAKE = 0.061D;
    private static final double FLY_STOP_EPS = 0.030D;
    private static final double HOVER_TRAIL = 1.30D;
    private static final double HOVER_SIDE = 0.50D;
    private static final double SWAY_AMPLITUDE = 0.14D;
    private static final double SWAY_SPEED = 0.07D;
    private static final double BOB_AMPLITUDE = 0.03D;
    private static final double BOB_SPEED = 0.055D;
    private static final double AIM_JITTER = 0.12D;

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
    private String expectedItemId = "block.minecraft.white_wool";
    private int minX;
    private int minY;
    private int minZ;
    private int maxX;
    private int maxY;
    private int maxZ;

    private int air = 0;
    private int lastAir = -1;
    private int frontierY = -1;
    private int tickCounter = 0;
    private int scanCounter = 0;
    private boolean statusDirty = true;

    private final Random rng = new Random();

    // Survey micro-pauses.
    private int surveyTicksLeft = 0;
    private int ticksUntilSurvey = 0;
    private double surveyGazeX = 0.0D;
    private double surveyGazeY = 0.0D;
    private double surveyGazeZ = 0.0D;

    // Click rhythm and slot synchronization.
    private int clickSpeed = 1;
    private int clickSpeedTicksLeft = 0;
    private int clickCooldownTicks = 0;
    private int slotSyncTicks = 0;
    private int recentClickX = 0;
    private int recentClickY = 0;
    private int recentClickZ = 0;
    private int recentClickTicks = 0;

    // Smooth camera + S-curve velocities.
    private boolean aimInitialized = false;
    private float aimYaw = 0.0F;
    private float aimPitch = 0.0F;
    private float aimYawVel = 0.0F;
    private float aimPitchVel = 0.0F;
    private float tremorYaw = 0.0F;
    private float tremorPitch = 0.0F;
    private float cameraTurnCap = CAMERA_MIN_TURN_SPEED;
    private int cameraCapTicksLeft = 0;
    private float facingTargetYaw = 0.0F;
    private float facingTargetPitch = 0.0F;

    // Mini-cluster arc gaze for the current target (2-4 adjacent cells in the active row).
    private boolean hasArcGaze = false;
    private double arcGazeX = 0.0D;
    private double arcGazeY = 0.0D;
    private double arcGazeZ = 0.0D;
    private double clusterCenterX = 0.0D;
    private double clusterCenterY = 0.0D;
    private double clusterCenterZ = 0.0D;
    private double clusterProgress = 0.0D;

    // Safe-height auto-lift state and reflected Input.JUMP fields. Intermediary names read from
    // client-intermediary.jar: class_746.field_3913 (class_744 input) -> jump flag field_3904;
    // class_310.field_1690 (GameOptions) -> jump key class_315.field_1903 -> pressed field_1653.
    // class_743.method_3129 refreshes field_3904 from the jump key every player tick, so both the
    // flag and the key's pressed state are set while lifting and released when lift ends.
    private boolean lifting = false;
    private int liftTicks = 0;
    private boolean jumpKeyHeld = false;
    private static boolean jumpFieldsResolved = false;
    private static Field jumpInputOwnerField = null;
    private static Field jumpFlagField = null;
    private static boolean jumpKeyResolved = false;
    private static Object jumpKeyBinding = null;
    private static Field jumpKeyPressedField = null;

    // Serpentine sweep across the lowest unfinished layer.
    private int sweepLayerY = -1;
    private int sweepZ = 0;
    private int sweepX = 0;
    private int sweepDirX = 1;
    private int sweepDirZ = 1;
    private boolean sweepExhausted = false;
    private boolean sweepDirty = true;

    // Placement target (the current cell of the sweep).
    private boolean hasTarget = false;
    private boolean targetInReach = false;
    private int targetCellX = 0;
    private int targetCellY = 0;
    private int targetCellZ = 0;
    private double aimPointX = 0.0D;
    private double aimPointY = 0.0D;
    private double aimPointZ = 0.0D;
    private boolean hasLastAim = false;
    private double lastAimX = 0.0D;
    private double lastAimZ = 0.0D;

    // Hover point trailing the current target cell.
    private boolean hasHover = false;
    private double hoverX = 0.0D;
    private double hoverY = 0.0D;
    private double hoverZ = 0.0D;
    private double swayPhase = 0.0D;

    private double flyVx = 0.0D;
    private double flyVy = 0.0D;
    private double flyVz = 0.0D;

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
        } else if ("done".equals(mode)) {
            holdFlightPosition(player);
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
        s.rightClickSpeed.value = 1;
        s.randomLooking.value = 0.1D;
        s.randomLooking113.value = 0.0D;
        s.freeLook.value = false;
        s.blockFreeLook.value = false;
        s.antiCheatCompatibility.value = false;
        s.smoothLook.value = false;
        s.smoothLookTicks.value = 1;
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
        expectedItemId = itemDescriptionId(blockId);
        hasBox = true;
        air = 0;
        lastAir = -1;
        frontierY = -1;
        scanCounter = 0;
        recentClickTicks = 0;
        clickCooldownTicks = 0;
        clickSpeedTicksLeft = 0;
        slotSyncTicks = 0;
        rollClickSpeed();
        rollCameraCap();
        aimInitialized = false;
        aimYawVel = 0.0F;
        aimPitchVel = 0.0F;
        tremorYaw = 0.0F;
        tremorPitch = 0.0F;
        hasTarget = false;
        hasLastAim = false;
        hasHover = false;
        sweepLayerY = -1;
        sweepDirty = true;
        swingSway();
        flyVx = 0.0D;
        flyVy = 0.0D;
        flyVz = 0.0D;

        clampIntoBox(player);
        player.method_18800(0.0D, 0.0D, 0.0D);
        class_1656 abilities = player.method_31549();
        if (abilities != null) {
            abilities.field_7479 = true;
            abilities.field_7478 = true;
        }
        syncAimToPlayer(player);

        updateScan(world, true);
        if (air <= 0) {
            finishDone(player);
            return;
        }
        initSweep(player);
        mode = "building";
        message = "flying";
        surveyTicksLeft = INITIAL_SURVEY_MIN_TICKS
                + rng.nextInt(INITIAL_SURVEY_MAX_TICKS - INITIAL_SURVEY_MIN_TICKS + 1);
        ticksUntilSurvey = rollSurveyInterval();
        pickSurveyGaze(player, world);
        statusDirty = true;
    }

    private int rollSurveyInterval() {
        return SURVEY_INTERVAL_MIN_TICKS + rng.nextInt(SURVEY_INTERVAL_MAX_TICKS - SURVEY_INTERVAL_MIN_TICKS + 1);
    }

    private void tickBuilding(class_746 player, class_638 world) {
        scanCounter++;
        if (scanCounter >= SCAN_INTERVAL_TICKS) {
            scanCounter = 0;
            updateScan(world, false);
        }
        if (air <= 0) {
            finishDone(player);
            return;
        }
        if (sweepLayerY != frontierY || sweepDirty) {
            initSweep(player);
        }
        class_1656 abilities = player.method_31549();
        if (abilities != null) {
            abilities.field_7479 = true;
            abilities.field_7478 = true;
        }

        if (slotSyncTicks > 0) {
            slotSyncTicks--;
        }
        if (!selectWool(player)) {
            if (!"no_wool".equals(message)) {
                message = "no_wool";
                statusDirty = true;
            }
        } else if ("no_wool".equals(message)) {
            message = "flying";
            statusDirty = true;
        }

        // Survey glance: 2-4 ticks, every 6-8 s; movement continues, clicks pause.
        if (surveyTicksLeft > 0) {
            surveyTicksLeft--;
            if (surveyTicksLeft == 0) {
                ticksUntilSurvey = rollSurveyInterval();
            }
        } else {
            ticksUntilSurvey--;
            if (ticksUntilSurvey <= 0) {
                surveyTicksLeft = SURVEY_PAUSE_MIN_TICKS
                        + rng.nextInt(SURVEY_PAUSE_MAX_TICKS - SURVEY_PAUSE_MIN_TICKS + 1);
                ticksUntilSurvey = rollSurveyInterval();
                pickSurveyGaze(player, world);
            }
        }

        if (clickCooldownTicks > 0) {
            clickCooldownTicks--;
        }
        if (recentClickTicks > 0) {
            recentClickTicks--;
        }
        if (clickSpeedTicksLeft > 0) {
            clickSpeedTicksLeft--;
            if (clickSpeedTicksLeft <= 0) {
                rollClickSpeed();
            }
        } else {
            rollClickSpeed();
        }
        if (cameraCapTicksLeft > 0) {
            cameraCapTicksLeft--;
            if (cameraCapTicksLeft <= 0) {
                rollCameraCap();
            }
        } else {
            rollCameraCap();
        }

        // Advance the sweep cursor if the current target is no longer placeable.
        if (hasTarget) {
            if (!isPlaceable(world, targetCellX, targetCellY, targetCellZ)
                    || isRecentClickTarget(targetCellX, targetCellY, targetCellZ)) {
                if (sweepX == targetCellX && sweepZ == targetCellZ) {
                    advanceSweep();
                }
                hasTarget = false;
            }
        }
        if (!hasTarget) {
            findNextTarget(world);
        }
        if (hasTarget) {
            updateHoverForTarget();
            updateClusterArc(world);
        } else {
            hasArcGaze = false;
        }
        if (!hasTarget && !hasHover) {
            setHoverOverBoxCenter();
        }

        updateFlight(player, world, hoverX, hoverY, hoverZ);

        boolean targetFound = hasTarget;
        if (targetFound) {
            double ex = player.method_23317();
            double ey = player.method_23318() + EYE_HEIGHT;
            double ez = player.method_23321();
            targetInReach = withinReach(ex, ey, ez, aimPointX, aimPointY, aimPointZ);
        } else {
            targetInReach = false;
        }

        double gazeX;
        double gazeY;
        double gazeZ;
        if (surveyTicksLeft > 0) {
            gazeX = surveyGazeX;
            gazeY = surveyGazeY;
            gazeZ = surveyGazeZ;
        } else if (targetFound) {
            if (hasArcGaze) {
                gazeX = arcGazeX;
                gazeY = arcGazeY;
                gazeZ = arcGazeZ;
            } else {
                gazeX = aimPointX;
                gazeY = aimPointY;
                gazeZ = aimPointZ;
            }
        } else if (hasLastAim) {
            gazeX = lastAimX;
            gazeY = frontierY < minY ? minY : frontierY;
            gazeZ = lastAimZ;
        } else {
            gazeX = hoverX;
            gazeY = hoverY - 1.0D;
            gazeZ = hoverZ;
        }
        updateCameraTowards(player, gazeX, gazeY, gazeZ);

        if (targetFound && targetInReach && surveyTicksLeft <= 0 && clickCooldownTicks <= 0 && slotSyncTicks <= 0) {
            if (cameraAlignedForClick()) {
                attemptPlace(player);
            }
        }
    }

    private void updateScan(class_638 world, boolean initial) {
        int previousFrontier = frontierY;
        int previousAir = lastAir;
        int count = 0;
        int lowestAir = -1;
        for (int y = minY; y <= maxY; y++) {
            for (int x = minX; x <= maxX; x++) {
                for (int z = minZ; z <= maxZ; z++) {
                    if (isAirAt(world, x, y, z)) {
                        count++;
                        if (lowestAir < 0) {
                            lowestAir = y;
                        }
                    }
                }
            }
        }
        air = count;
        frontierY = lowestAir;
        if (!initial) {
            if (previousFrontier != lowestAir) {
                hasTarget = false;
                targetInReach = false;
                sweepDirty = true;
            } else if (previousAir >= 0 && count > previousAir) {
                // New air opened on the current layer (explosion crater): restart the sweep.
                hasTarget = false;
                targetInReach = false;
                sweepDirty = true;
            }
        }
        lastAir = count;
    }

    private void finishDone(class_746 player) {
        mode = "done";
        message = "done";
        air = 0;
        lastAir = 0;
        frontierY = -1;
        hasTarget = false;
        targetInReach = false;
        sweepExhausted = true;
        surveyTicksLeft = 0;
        flyVx = 0.0D;
        flyVy = 0.0D;
        flyVz = 0.0D;
        lifting = false;
        liftTicks = 0;
        hasArcGaze = false;
        if (jumpKeyHeld) {
            setJumpInput(player, false);
        }
        if (player != null) {
            player.method_18800(0.0D, 0.0D, 0.0D);
            class_1656 abilities = player.method_31549();
            if (abilities != null) {
                abilities.field_7479 = true;
                abilities.field_7478 = true;
            }
        }
        statusDirty = true;
    }

    private void holdFlightPosition(class_746 player) {
        if (player == null) {
            return;
        }
        class_1656 abilities = player.method_31549();
        if (abilities != null) {
            abilities.field_7479 = true;
            abilities.field_7478 = true;
        }
        player.method_18800(0.0D, 0.0D, 0.0D);
    }

    // --- Flight -----------------------------------------------------------------

    private void updateFlight(class_746 player, class_638 world, double targetX, double targetY, double targetZ) {
        double px = player.method_23317();
        double py = player.method_23318();
        double pz = player.method_23321();

        // Gentle sway/bob around the hover point: soft curved flight instead of a rigid rail.
        double phase = tickCounter * SWAY_SPEED + swayPhase;
        double tx = clamp(targetX, safeMinX(), safeMaxX());
        double ty = clamp(targetY + Math.sin(tickCounter * BOB_SPEED + swayPhase) * BOB_AMPLITUDE, safeMinY(), safeMaxY());
        double tz = clamp(targetZ + Math.sin(phase) * SWAY_AMPLITUDE, safeMinZ(), safeMaxZ());

        double dx = tx - px;
        double dy = ty - py;
        double dz = tz - pz;
        double dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        double desiredSpeed = dist < FLY_STOP_EPS ? 0.0D : Math.min(FLY_MAX_SPEED, dist * FLY_APPROACH_GAIN);
        double dvx = 0.0D;
        double dvy = 0.0D;
        double dvz = 0.0D;
        if (dist > 1.0E-6D) {
            double inv = desiredSpeed / dist;
            dvx = dx * inv;
            dvy = dy * inv;
            dvz = dz * inv;
        }
        double ex = dvx - flyVx;
        double ey = dvy - flyVy;
        double ez = dvz - flyVz;
        double errMag = Math.sqrt(ex * ex + ey * ey + ez * ez);
        if (errMag > 1.0E-9D) {
            double speed = Math.sqrt(flyVx * flyVx + flyVy * flyVy + flyVz * flyVz);
            double limit = desiredSpeed < speed ? FLY_BRAKE : FLY_ACCEL;
            double step = Math.min(errMag, limit);
            double scale = step / errMag;
            flyVx += ex * scale;
            flyVy += ey * scale;
            flyVz += ez * scale;
        }

        // Auto-lift: keep the feet 2.0-2.3 blocks above the active band's lowest layer. If the
        // vertical gap to that layer drops under 1.6 blocks, the feet sink below the band top, or
        // the player box overlaps the block being placed, force Input.JUMP and add an upward
        // impulse so the bot climbs back to safe height instead of clipping into placed blocks.
        int layer = frontierY < minY ? minY : frontierY;
        int bandTopY = Math.min(layer + SWEEP_BAND_LAYERS - 1, maxY);
        double bandTopSurface = bandTopY + 1.0D;
        double layerGap = py - layer;
        boolean insidePlacing = isFeetInsidePlacingBlock(world, px, py, pz);
        boolean lift = layerGap < LIFT_TRIGGER_GAP || py < bandTopSurface || insidePlacing;
        lifting = lift;
        if (lift) {
            liftTicks++;
            setJumpInput(player, true);
            double climb = (ty - py) * 0.60D + LIFT_IMPULSE;
            climb = clamp(climb, LIFT_MIN_CLIMB, LIFT_MAX_CLIMB);
            flyVy = Math.min(LIFT_MAX_CLIMB, Math.max(flyVy + LIFT_IMPULSE, climb));
        } else {
            liftTicks = 0;
            if (jumpKeyHeld) {
                setJumpInput(player, false);
            }
        }

        double nx = px + flyVx;
        double ny = py + flyVy;
        double nz = pz + flyVz;
        if (nx < safeMinX()) {
            nx = safeMinX();
            flyVx = 0.0D;
        } else if (nx > safeMaxX()) {
            nx = safeMaxX();
            flyVx = 0.0D;
        }
        if (ny < safeMinY()) {
            ny = safeMinY();
            flyVy = 0.0D;
        } else if (ny > safeMaxY()) {
            ny = safeMaxY();
            flyVy = 0.0D;
        }
        if (nz < safeMinZ()) {
            nz = safeMinZ();
            flyVz = 0.0D;
        } else if (nz > safeMaxZ()) {
            nz = safeMaxZ();
            flyVz = 0.0D;
        }
        player.method_5814(nx, ny, nz);
        // The vanilla physics pass runs before END_CLIENT_TICK; zero residual motion so flight
        // position is exactly the integrated path above and gravity never fights it.
        player.method_18800(0.0D, 0.0D, 0.0D);
    }

    private void clampIntoBox(class_746 player) {
        double x = clamp(player.method_23317(), safeMinX(), safeMaxX());
        double y = clamp(player.method_23318(), safeMinY(), safeMaxY());
        double z = clamp(player.method_23321(), safeMinZ(), safeMaxZ());
        player.method_5814(x, y, z);
    }

    private void swingSway() {
        swayPhase = rng.nextDouble() * Math.PI * 2.0D;
    }

    // --- Serpentine sweep ---------------------------------------------------------

    private void initSweep(class_746 player) {
        sweepLayerY = frontierY;
        sweepDirty = false;
        sweepExhausted = false;
        double px = player.method_23317();
        double pz = player.method_23321();
        sweepDirX = px <= boxCenterX() ? 1 : -1;
        sweepDirZ = pz <= boxCenterZ() ? 1 : -1;
        sweepZ = sweepDirZ > 0 ? minZ : maxZ;
        sweepX = sweepDirX > 0 ? minX : maxX;
        hasTarget = false;
        targetInReach = false;
        swingSway();
    }

    private void advanceSweep() {
        int nx = sweepX + sweepDirX;
        if (nx < minX || nx > maxX) {
            int nz = sweepZ + sweepDirZ;
            if (nz < minZ || nz > maxZ) {
                sweepExhausted = true;
                return;
            }
            sweepZ = nz;
            sweepDirX = -sweepDirX;
            sweepX = sweepDirX > 0 ? minX : maxX;
        } else {
            sweepX = nx;
        }
    }

    // Finds the next cell in the sweep. The active band is SWEEP_BAND_LAYERS tall: at each
    // column the base layer is closed first, then the layers above it in the same column, so two
    // adjacent layers (Y and Y+1) grow together in the current corner/cluster instead of waiting
    // for the whole horizontal layer to finish.
    private void findNextTarget(class_638 world) {
        int layer = frontierY;
        if (layer < minY) {
            hasTarget = false;
            return;
        }
        int guard = 0;
        while (!sweepExhausted && guard < 4096) {
            guard++;
            if (sweepX >= minX && sweepX <= maxX && sweepZ >= minZ && sweepZ <= maxZ) {
                int topY = Math.min(layer + SWEEP_BAND_LAYERS - 1, maxY);
                for (int y = layer; y <= topY; y++) {
                    if (isPlaceable(world, sweepX, y, sweepZ)
                            && !isRecentClickTarget(sweepX, y, sweepZ)) {
                        hasTarget = true;
                        targetCellX = sweepX;
                        targetCellY = y;
                        targetCellZ = sweepZ;
                        aimPointX = cellAimX(sweepX, sweepZ);
                        aimPointY = y;
                        aimPointZ = cellAimZ(y, sweepX, sweepZ);
                        lastAimX = aimPointX;
                        lastAimZ = aimPointZ;
                        hasLastAim = true;
                        return;
                    }
                }
                if (isWaitingForColumnUpdate(world, layer, topY)) {
                    hasTarget = false;
                    return;
                }
            }
            advanceSweep();
        }
        hasTarget = false;
    }

    // After the base block of the current column is placed, the client may need a tick to predict
    // it; hold the sweep on this column briefly so the upper band layer is not skipped.
    private boolean isWaitingForColumnUpdate(class_638 world, int layer, int topY) {
        if (recentClickTicks <= 0 || recentClickX != sweepX || recentClickZ != sweepZ) {
            return false;
        }
        int above = recentClickY + 1;
        return recentClickY >= layer && recentClickY < topY && above <= topY
                && isAirAt(world, sweepX, above, sweepZ);
    }

    private void updateHoverForTarget() {
        double cx = targetCellX + 0.5D;
        double cz = targetCellZ + 0.5D;
        double side = cz <= boxCenterZ() ? HOVER_SIDE : -HOVER_SIDE;
        double hx = cx - sweepDirX * HOVER_TRAIL;
        double hz = cz + side;
        hoverX = clamp(hx, safeMinX(), safeMaxX());
        hoverZ = clamp(hz, safeMinZ(), safeMaxZ());
        // One hover height per band keeps the flight level steady while the aim alternates
        // between the base and the upper cell of the same column.
        hoverY = hoverYFor(frontierY < minY ? minY : frontierY);
        hasHover = true;
    }

    private void setHoverOverBoxCenter() {
        hoverX = boxCenterX();
        hoverY = hoverYFor(frontierY < minY ? minY : frontierY);
        hoverZ = boxCenterZ();
        hasHover = true;
    }

    private double hoverYFor(int layerY) {
        int bandTopY = Math.min(layerY + SWEEP_BAND_LAYERS - 1, maxY);
        // Two-layer bands: feet 2.2 above the base layer (0.2 above the band's top surface).
        // A single-layer top band (layer == maxY): feet 1.0 above the block top (2.0 above layer).
        double desired = Math.min(layerY + HOVER_ABOVE_LAYER, bandTopY + 1.0D + HOVER_TOP_HOLD);
        return clamp(desired, minY, maxY + HOVER_TOP_EXTRA);
    }

    private boolean isFeetInsidePlacingBlock(class_638 world, double px, double py, double pz) {
        double minPx = px - PLAYER_HALF_WIDTH;
        double maxPx = px + PLAYER_HALF_WIDTH;
        double minPz = pz - PLAYER_HALF_WIDTH;
        double maxPz = pz + PLAYER_HALF_WIDTH;
        if (hasTarget) {
            if (maxPx > targetCellX && minPx < targetCellX + 1.0D
                    && maxPz > targetCellZ && minPz < targetCellZ + 1.0D
                    && py + PLAYER_HEIGHT > targetCellY && py < targetCellY + 1.0D) {
                return true;
            }
        }
        int feetY = (int) Math.floor(py + 0.02D);
        int x0 = (int) Math.floor(minPx);
        int x1 = (int) Math.floor(maxPx);
        int z0 = (int) Math.floor(minPz);
        int z1 = (int) Math.floor(maxPz);
        for (int x = x0; x <= x1; x++) {
            for (int z = z0; z <= z1; z++) {
                if (py < feetY + 1.0D && !isAirAt(world, x, feetY, z)) {
                    return true;
                }
            }
        }
        return false;
    }

    private void setJumpInput(class_746 player, boolean pressed) {
        try {
            if (!jumpFieldsResolved) {
                jumpFieldsResolved = true;
                Class<?> playerClass = player == null ? Class.forName("net.minecraft.class_746") : player.getClass();
                jumpInputOwnerField = playerClass.getField("field_3913");
                Class<?> inputClass = jumpInputOwnerField.getType();
                jumpFlagField = inputClass.getField("field_3904");
            }
            if (player != null && jumpInputOwnerField != null && jumpFlagField != null) {
                Object input = jumpInputOwnerField.get(player);
                if (input != null) {
                    jumpFlagField.setBoolean(input, pressed);
                }
            }
        } catch (Throwable ignored) {
            jumpInputOwnerField = null;
            jumpFlagField = null;
        }
        try {
            if (!jumpKeyResolved) {
                jumpKeyResolved = true;
                class_310 mc = class_310.method_1551();
                if (mc != null) {
                    Field optionsField = mc.getClass().getField("field_1690");
                    Object options = optionsField.get(mc);
                    if (options != null) {
                        Field keyField = options.getClass().getField("field_1903");
                        Object key = keyField.get(options);
                        if (key != null) {
                            Field pressedField = key.getClass().getDeclaredField("field_1653");
                            pressedField.setAccessible(true);
                            jumpKeyBinding = key;
                            jumpKeyPressedField = pressedField;
                        }
                    }
                }
            }
            if (jumpKeyBinding != null && jumpKeyPressedField != null) {
                jumpKeyPressedField.setBoolean(jumpKeyBinding, pressed);
                jumpKeyHeld = pressed;
            }
        } catch (Throwable ignored) {
            jumpKeyBinding = null;
            jumpKeyPressedField = null;
        }
    }

    // Partitions the active row into deterministic chunks of 2-4 adjacent columns and computes the
    // arc gaze for the current target: cell aim pulled toward the chunk center by 4t(1-t), so at
    // mid-cluster the gaze passes exactly through the mini-cluster center and eases back to the
    // cell aim at chunk edges (no discontinuity when the next chunk starts).
    private void updateClusterArc(class_638 world) {
        int layer = frontierY;
        if (layer < minY) {
            hasArcGaze = false;
            return;
        }
        int bandTop = Math.min(layer + SWEEP_BAND_LAYERS - 1, maxY);
        int dirX = sweepDirX >= 0 ? 1 : -1;
        int rowStart = dirX > 0 ? minX : maxX;
        int rowLength = maxX - minX + 1;
        int offset = 0;
        int chunkOrdinal = 0;
        int chunkStartX = targetCellX;
        int chunkLength = 1;
        int indexInChunk = 0;
        boolean foundChunk = false;
        while (offset < rowLength && chunkOrdinal < 128) {
            int step = Math.min(clusterChunkLength(targetCellZ, chunkOrdinal), rowLength - offset);
            for (int k = 0; k < step; k++) {
                int cx = rowStart + dirX * (offset + k);
                if (cx == targetCellX) {
                    chunkStartX = rowStart + dirX * offset;
                    chunkLength = step;
                    indexInChunk = k;
                    foundChunk = true;
                    break;
                }
            }
            if (foundChunk) {
                break;
            }
            offset += step;
            chunkOrdinal++;
        }
        if (!foundChunk) {
            hasArcGaze = false;
            return;
        }

        double sumX = 0.0D;
        double sumY = 0.0D;
        double sumZ = 0.0D;
        int count = 0;
        for (int k = 0; k < chunkLength; k++) {
            int cx = chunkStartX + dirX * k;
            if (cx < minX || cx > maxX) {
                continue;
            }
            int cellY = -1;
            for (int y = layer; y <= bandTop; y++) {
                if (isAirAt(world, cx, y, targetCellZ)) {
                    cellY = y;
                    break;
                }
            }
            if (cellY < 0) {
                continue;
            }
            sumX += cx + 0.5D;
            sumY += cellY;
            sumZ += targetCellZ + 0.5D;
            count++;
        }
        if (count == 0) {
            hasArcGaze = false;
            return;
        }
        clusterCenterX = sumX / count;
        clusterCenterY = sumY / count;
        clusterCenterZ = sumZ / count;
        clusterProgress = chunkLength <= 1 ? 0.0D : (double) indexInChunk / (double) (chunkLength - 1);
        double t = clamp(clusterProgress, 0.0D, 1.0D);
        double pull = CLUSTER_ARC_PULL * 4.0D * t * (1.0D - t);
        arcGazeX = aimPointX + (clusterCenterX - aimPointX) * pull;
        arcGazeY = aimPointY + (clusterCenterY - aimPointY) * pull;
        arcGazeZ = aimPointZ + (clusterCenterZ - aimPointZ) * pull;
        hasArcGaze = true;
    }

    private int clusterChunkLength(int rowZ, int chunkOrdinal) {
        int h = rowZ * 73856093 ^ chunkOrdinal * 19349663 ^ 0x5BD1E995;
        h ^= (h >>> 15);
        h *= 1274126177;
        h ^= (h >>> 16);
        int span = CLUSTER_MAX_CELLS - CLUSTER_MIN_CELLS + 1;
        return CLUSTER_MIN_CELLS + Math.floorMod(h, span);
    }

    // --- Target helpers -----------------------------------------------------------

    private boolean withinReach(double ex, double ey, double ez, double ax, double ay, double az) {
        double dx = ax - ex;
        double dy = ay - ey;
        double dz = az - ez;
        return dx * dx + dy * dy + dz * dz <= REACH_LIMIT * REACH_LIMIT;
    }

    private boolean isRecentClickTarget(int x, int y, int z) {
        return recentClickTicks > 0 && recentClickX == x && recentClickY == y && recentClickZ == z;
    }

    private boolean isPlaceable(class_638 world, int x, int y, int z) {
        return isAirAt(world, x, y, z) && !isAirAt(world, x, y - 1, z);
    }

    private double cellAimX(int x, int z) {
        return x + 0.5D + cellJitter(x, z, 17) * AIM_JITTER;
    }

    private double cellAimZ(int y, int x, int z) {
        return z + 0.5D + cellJitter(x * 31 + y, z * 17 + x, 53) * AIM_JITTER;
    }

    private double cellJitter(int a, int b, int salt) {
        int h = a * 73856093 ^ b * 19349663 ^ salt * 83492791;
        h ^= (h >>> 13);
        h *= 1274126177;
        h ^= (h >>> 16);
        return ((h & 0xFFFF) / 65535.0D) - 0.5D;
    }

    private void attemptPlace(class_746 player) {
        if (!selectWool(player)) {
            if (!"no_wool".equals(message)) {
                message = "no_wool";
                statusDirty = true;
            }
            return;
        }
        class_310 mc = class_310.method_1551();
        if (mc == null || mc.field_1761 == null) {
            return;
        }
        class_243 hitVec = new class_243(aimPointX, aimPointY, aimPointZ);
        class_2338 blockPos = new class_2338(targetCellX, targetCellY - 1, targetCellZ);
        class_3965 hit = new class_3965(hitVec, class_2350.field_11036, blockPos, false);
        class_1269 result = mc.field_1761.method_2896(player, class_1268.field_5808, hit);
        boolean placed = result != null && result.method_23665();
        if (placed) {
            recentClickX = targetCellX;
            recentClickY = targetCellY;
            recentClickZ = targetCellZ;
            recentClickTicks = CLICK_CONFIRM_TICKS;
            // Stay on the current sweep column: findNextTarget closes the upper band layer here
            // before the sweep advances to the next column.
            hasTarget = false;
            targetInReach = false;
        }
        clickCooldownTicks = placed ? clickSpeed : Math.max(clickSpeed, 2);
    }

    private void rollClickSpeed() {
        clickSpeed = RIGHT_CLICK_SPEED_TICKS;
        clickSpeedTicksLeft = CLICK_BURST_MIN_TICKS
                + rng.nextInt(CLICK_BURST_MAX_TICKS - CLICK_BURST_MIN_TICKS + 1);
    }

    // --- Camera -------------------------------------------------------------------

    private void syncAimToPlayer(class_746 player) {
        aimYaw = wrapDegrees(player.method_36454());
        aimPitch = player.method_36455();
        aimYawVel = 0.0F;
        aimPitchVel = 0.0F;
        facingTargetYaw = aimYaw;
        facingTargetPitch = aimPitch;
        aimInitialized = true;
    }

    private void rollCameraCap() {
        cameraTurnCap = CAMERA_MIN_TURN_SPEED + rng.nextFloat() * (CAMERA_MAX_TURN_SPEED - CAMERA_MIN_TURN_SPEED);
        cameraCapTicksLeft = CAMERA_CAP_REROLL_MIN_TICKS
                + rng.nextInt(CAMERA_CAP_REROLL_MAX_TICKS - CAMERA_CAP_REROLL_MIN_TICKS + 1);
    }

    private void updateCameraTowards(class_746 player, double gazeX, double gazeY, double gazeZ) {
        if (!aimInitialized) {
            syncAimToPlayer(player);
        }
        double ex = player.method_23317();
        double ey = player.method_23318() + EYE_HEIGHT;
        double ez = player.method_23321();
        double dx = gazeX - ex;
        double dy = gazeY - ey;
        double dz = gazeZ - ez;
        double horizontal = Math.sqrt(dx * dx + dz * dz);
        float targetYaw = horizontal < 0.20D ? facingTargetYaw
                : (float) (Math.toDegrees(Math.atan2(dz, dx)) - 90.0D);
        float targetPitch = (float) (-Math.toDegrees(Math.atan2(dy, Math.max(horizontal, 1.0E-4D))));
        facingTargetYaw = targetYaw;
        facingTargetPitch = targetPitch;

        float yawError = wrapDegrees(targetYaw - aimYaw);
        float pitchError = targetPitch - aimPitch;
        aimYawVel = stepInertial(aimYawVel, yawError, cameraTurnCap);
        aimPitchVel = stepInertial(aimPitchVel, pitchError, cameraTurnCap);
        aimYaw = wrapDegrees(aimYaw + aimYawVel);
        aimPitch = clamp(aimPitch + aimPitchVel, -89.0F, 89.0F);

        float targetTremorYaw = (rng.nextFloat() - 0.5F) * 2.0F * CAMERA_TREMOR_DEG;
        float targetTremorPitch = (rng.nextFloat() - 0.5F) * 2.0F * CAMERA_TREMOR_DEG;
        tremorYaw += (targetTremorYaw - tremorYaw) * TREMOR_SMOOTHING;
        tremorPitch += (targetTremorPitch - tremorPitch) * TREMOR_SMOOTHING;
        tremorYaw = clamp(tremorYaw, -CAMERA_TREMOR_DEG, CAMERA_TREMOR_DEG);
        tremorPitch = clamp(tremorPitch, -CAMERA_TREMOR_DEG, CAMERA_TREMOR_DEG);
        player.method_36456(wrapDegrees(aimYaw + tremorYaw));
        player.method_36457(clamp(aimPitch + tremorPitch, -89.0F, 89.0F));
    }

    // Inertial spring-damper per axis: accel = K*error - C*velocity, clamped to the accel cap and
    // the rolled 6-9 deg/tick speed cap. Slightly underdamped (C=0.66) gives a 0.4-1.2 deg
    // overshoot on 12-45 deg turns and settles in ~9-19 ticks without snapping.
    private float stepInertial(float velocity, float error, float maxSpeed) {
        if (Math.abs(error) <= CAMERA_SNAP_DEG && Math.abs(velocity) <= CAMERA_SNAP_VEL) {
            return 0.0F;
        }
        float accel = CAMERA_STIFFNESS * error - CAMERA_DAMPING * velocity;
        accel = clamp(accel, -CAMERA_MAX_ACCEL, CAMERA_MAX_ACCEL);
        float next = velocity + accel;
        return clamp(next, -maxSpeed, maxSpeed);
    }

    private boolean cameraAlignedForClick() {
        float yawError = Math.abs(wrapDegrees(facingTargetYaw - aimYaw));
        float pitchError = Math.abs(facingTargetPitch - aimPitch);
        return yawError <= CLICK_ALIGN_YAW_DEG && pitchError <= CLICK_ALIGN_PITCH_DEG;
    }

    private void pickSurveyGaze(class_746 player, class_638 world) {
        int layer = frontierY;
        if (layer < minY) {
            layer = minY;
        }
        double baseX = hasLastAim ? lastAimX : player.method_23317();
        double baseZ = hasLastAim ? lastAimZ : player.method_23321();
        double foundX = Double.NaN;
        double foundZ = Double.NaN;
        for (int attempt = 0; attempt < 24; attempt++) {
            int x = minX + rng.nextInt(maxX - minX + 1);
            int z = minZ + rng.nextInt(maxZ - minZ + 1);
            double dx = (x + 0.5D) - baseX;
            double dz = (z + 0.5D) - baseZ;
            double d2 = dx * dx + dz * dz;
            if (d2 < 4.0D || d2 > 20.25D) {
                continue;
            }
            if (hasTarget && x == targetCellX && z == targetCellZ) {
                continue;
            }
            foundX = x + 0.5D + (rng.nextDouble() - 0.5D) * 0.5D;
            foundZ = z + 0.5D + (rng.nextDouble() - 0.5D) * 0.5D;
            break;
        }
        if (Double.isNaN(foundX)) {
            foundX = boxCenterX() + (rng.nextDouble() - 0.5D) * 4.0D;
            foundZ = boxCenterZ() + (rng.nextDouble() - 0.5D) * 4.0D;
        }
        surveyGazeX = clamp(foundX, safeMinX(), safeMaxX());
        surveyGazeY = layer;
        surveyGazeZ = clamp(foundZ, safeMinZ(), safeMaxZ());
    }

    // --- Lifecycle ----------------------------------------------------------------

    private void cancelAll() {
        hasTarget = false;
        targetInReach = false;
        hasLastAim = false;
        hasHover = false;
        sweepExhausted = true;
        sweepLayerY = -1;
        surveyTicksLeft = 0;
        ticksUntilSurvey = 0;
        clickCooldownTicks = 0;
        slotSyncTicks = 0;
        recentClickTicks = 0;
        aimYawVel = 0.0F;
        aimPitchVel = 0.0F;
        tremorYaw = 0.0F;
        tremorPitch = 0.0F;
        flyVx = 0.0D;
        flyVy = 0.0D;
        flyVz = 0.0D;
        lifting = false;
        liftTicks = 0;
        hasArcGaze = false;
        clusterProgress = 0.0D;
        if (jumpKeyHeld) {
            setJumpInput(null, false);
        }
        frontierY = -1;
        lastAir = -1;
        air = 0;
        if (baritone != null) {
            try {
                baritone.getPathingBehavior().cancelEverything();
            } catch (Throwable ignored) {
                // Pathing behaviour may not be ready yet.
            }
            try {
                baritone.getInputOverrideHandler().clearAllKeys();
            } catch (Throwable ignored) {
                // Input override handler unavailable.
            }
        }
        class_310 mc = class_310.method_1551();
        class_746 player = mc == null ? null : mc.field_1724;
        if (player != null) {
            player.method_18800(0.0D, 0.0D, 0.0D);
            class_1656 abilities = player.method_31549();
            if (abilities != null) {
                abilities.field_7479 = false;
                abilities.field_7478 = false;
            }
        }
        statusDirty = true;
    }

    private String itemDescriptionId(String id) {
        String clean = id == null ? "minecraft:white_wool" : id.trim();
        int colon = clean.indexOf(':');
        String namespace = colon > 0 ? clean.substring(0, colon) : "minecraft";
        String path = colon > 0 ? clean.substring(colon + 1) : clean;
        // Block items (white_wool) report "block.minecraft.white_wool"; pure items use "item.*".
        return "block." + namespace + "." + path;
    }

    private boolean selectWool(class_746 player) {
        class_1661 inventory = player.method_31548();
        if (inventory == null) {
            return false;
        }
        for (int slot = 0; slot < 9; slot++) {
            class_1799 stack = inventory.method_5438(slot);
            if (stack != null && !stack.method_7960() && matchesExpected(stack.method_7922())) {
                if (inventory.field_7545 != slot) {
                    inventory.field_7545 = slot;
                    // One full tick lets the selected-slot packet reach the server before the click.
                    slotSyncTicks = 2;
                }
                return true;
            }
        }
        return false;
    }

    private boolean matchesExpected(String descId) {
        if (descId == null) {
            return false;
        }
        if (expectedItemId.equals(descId)) {
            return true;
        }
        int dot = expectedItemId.indexOf('.');
        return dot > 0 && ("item" + expectedItemId.substring(dot)).equals(descId);
    }

    private boolean isAirAt(class_638 world, int x, int y, int z) {
        class_2680 state = world.method_8320(new class_2338(x, y, z));
        return state == null || state.method_26215();
    }

    private double boxCenterX() {
        return (minX + maxX + 1) * 0.5D;
    }

    private double boxCenterZ() {
        return (minZ + maxZ + 1) * 0.5D;
    }

    private double safeMinX() {
        return minX + BOX_MARGIN;
    }

    private double safeMaxX() {
        return maxX + 1.0D - BOX_MARGIN;
    }

    private double safeMinZ() {
        return minZ + BOX_MARGIN;
    }

    private double safeMaxZ() {
        return maxZ + 1.0D - BOX_MARGIN;
    }

    private double safeMinY() {
        return minY;
    }

    private double safeMaxY() {
        return maxY + HOVER_TOP_EXTRA;
    }

    private static float wrapDegrees(float degrees) {
        float wrapped = degrees % 360.0F;
        if (wrapped >= 180.0F) {
            wrapped -= 360.0F;
        }
        if (wrapped < -180.0F) {
            wrapped += 360.0F;
        }
        return wrapped;
    }

    private static float clamp(float value, float low, float high) {
        return Math.max(low, Math.min(high, value));
    }

    private static double clamp(double value, double low, double high) {
        return Math.max(low, Math.min(high, value));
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
        sb.append(";phase=").append("building".equals(mode) ? "building" : ("done".equals(mode) ? "done" : "idle"));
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
