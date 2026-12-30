package tiktokbox.glassshellguard;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockExplodeEvent;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.scheduler.BukkitRunnable;
import org.bukkit.util.Vector;

/**
 * GlassShellGuard - Paper 1.20.4 micro-plugin.
 *
 * 1) Cancels destruction of minecraft:glass blocks by any explosion (TNT, creeper,
 *    fireball, beds, etc.) so the outer glass shell of the 10x10x10 box stays
 *    intact while wool, TNT and mobs inside the box still blast normally.
 * 2) Makes players immune to explosion damage and explosion knockback:
 *    - EntityDamageEvent (BLOCK_EXPLOSION / ENTITY_EXPLOSION) is cancelled;
 *    - every player near an explosion is snapshotted (position + velocity) when the
 *      explosion event fires and is put back one tick later if the blast moved them.
 */
public final class GlassShellGuard extends JavaPlugin implements Listener {

    /** Players within this radius of the blast are tracked for knockback correction. */
    private static final double GUARD_RADIUS = 16.0;
    /** Horizontal displacement in one tick above normal walking speed counts as blast knockback. */
    private static final double KNOCKBACK_STEP = 0.42;
    /** How many ticks after an explosion the anchor tracker keeps neutralizing blast knockback. */
    private static final int GUARD_TICKS = 14;

    @Override
    public void onEnable() {
        getServer().getPluginManager().registerEvents(this, this);
        getLogger().info("GlassShellGuard enabled: glass is immune to explosions; players take no explosion damage or knockback");
    }

    // --- Glass shell protection ---------------------------------------------

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onEntityExplode(EntityExplodeEvent event) {
        removeGlass(event.blockList());
        guardPlayers(event.getLocation());
    }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onBlockExplode(BlockExplodeEvent event) {
        removeGlass(event.blockList());
        guardPlayers(event.getBlock().getLocation().add(0.5, 0.5, 0.5));
    }

    /** Removes every GLASS block from the explosion's destroy list. */
    private int removeGlass(List<Block> blocks) {
        int removed = 0;
        Iterator<Block> iterator = blocks.iterator();
        while (iterator.hasNext()) {
            Block block = iterator.next();
            if (block.getType() == Material.GLASS) {
                iterator.remove();
                removed++;
            }
        }
        return removed;
    }

    // --- Player explosion immunity ------------------------------------------

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onEntityDamage(EntityDamageEvent event) {
        if (!(event.getEntity() instanceof Player)) {
            return;
        }
        EntityDamageEvent.DamageCause cause = event.getCause();
        if (cause == EntityDamageEvent.DamageCause.BLOCK_EXPLOSION
            || cause == EntityDamageEvent.DamageCause.ENTITY_EXPLOSION) {
            event.setCancelled(true);
        }
    }

    /**
     * Tracks every player near the blast for a few ticks. Vanilla (and the client's own
     * explosion prediction) pushes players with setDeltaMovement(), and the pushed position
     * reaches the server a tick or two after the event. Each tick the player's position is
     * compared with an anchor that follows normal walking (<= ~0.35 blocks/tick horizontally);
     * any single-tick horizontal jump above KNOCKBACK_STEP is blast knockback, so the player
     * is teleported back to the anchor and their velocity is zeroed.
     */
    private void guardPlayers(Location center) {
        if (center.getWorld() == null) {
            return;
        }
        final List<Player> nearby = new ArrayList<>();
        for (Entity entity : center.getWorld().getNearbyEntities(center, GUARD_RADIUS, GUARD_RADIUS, GUARD_RADIUS)) {
            if (entity instanceof Player) {
                nearby.add((Player) entity);
            }
        }
        if (nearby.isEmpty()) {
            return;
        }
        final Map<UUID, Location> anchors = new HashMap<>();
        for (Player player : nearby) {
            anchors.put(player.getUniqueId(), player.getLocation().clone());
        }
        new BukkitRunnable() {
            private int ticks = 0;
            private final List<UUID> reported = new ArrayList<>();

            @Override
            public void run() {
                ticks++;
                for (Player player : nearby) {
                    if (!player.isOnline()) {
                        continue;
                    }
                    UUID id = player.getUniqueId();
                    Location anchor = anchors.get(id);
                    if (anchor == null || !player.getWorld().equals(anchor.getWorld())) {
                        continue;
                    }
                    Location now = player.getLocation();
                    double dx = now.getX() - anchor.getX();
                    double dz = now.getZ() - anchor.getZ();
                    double horizontalSq = dx * dx + dz * dz;
                    if (horizontalSq >= KNOCKBACK_STEP * KNOCKBACK_STEP) {
                        if (!reported.contains(id)) {
                            reported.add(id);
                            getLogger().info("Neutralized explosion knockback for " + player.getName()
                                + " (displacement " + String.format("%.2f", Math.sqrt(horizontalSq)) + " blocks)");
                        }
                        player.teleport(anchor);
                        player.setVelocity(new Vector(0.0, 0.0, 0.0));
                        player.setFallDistance(0.0F);
                    } else {
                        // Normal movement (walking, jumping, falling): the anchor follows the player.
                        anchor.setX(now.getX());
                        anchor.setY(now.getY());
                        anchor.setZ(now.getZ());
                        anchor.setYaw(now.getYaw());
                        anchor.setPitch(now.getPitch());
                    }
                }
                if (ticks >= GUARD_TICKS) {
                    cancel();
                }
            }
        }.runTaskTimer(this, 1L, 1L);
    }
}
