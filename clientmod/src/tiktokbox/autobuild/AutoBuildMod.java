// Java, clientmod/src/tiktokbox/autobuild/AutoBuildMod.java, Fabric client entrypoint (MC 1.20.4)
package tiktokbox.autobuild;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;

public final class AutoBuildMod implements ClientModInitializer {
    @Override
    public void onInitializeClient() {
        ClientTickEvents.END_CLIENT_TICK.register(AutoBuild::onTick);
    }
}
