package tiktokbox.glassshellguard;

import java.util.Iterator;
import java.util.List;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockExplodeEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.plugin.java.JavaPlugin;

/**
 * GlassShellGuard - Paper 1.20.4 micro-plugin.
 *
 * Cancels destruction of minecraft:glass blocks by any explosion (TNT, creeper,
 * fireball, beds, etc.) so the outer glass shell of the 10x10x10 box stays
 * intact while wool, TNT and mobs inside the box still blast normally.
 */
public final class GlassShellGuard extends JavaPlugin implements Listener {

    @Override
    public void onEnable() {
        getServer().getPluginManager().registerEvents(this, this);
        getLogger().info("GlassShellGuard enabled: minecraft:glass is immune to explosions");
    }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onEntityExplode(EntityExplodeEvent event) {
        removeGlass(event.blockList());
    }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onBlockExplode(BlockExplodeEvent event) {
        removeGlass(event.blockList());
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
}
