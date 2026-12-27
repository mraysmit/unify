package dev.mars.jtable.host;

import dev.mars.jtable.definitions.*;
import dev.mars.jtable.host.Configuration.*;

import java.util.*;
import java.util.function.Function;

/** One transaction per host operation. A non-Ok result rolls the entire operation back. */
public interface ConfigurationStore {
    enum Lock { READ, DESIGN, ADMIN, WORKER }

    <T> Result<T> transaction(Actor actor, Lock lock, UUID namespace, Function<Session, Result<T>> work);

    interface Session extends DefinitionStore, RunStore {
        void importVersion(NamespaceId ns, VersionRef version, String name, Envelope content,
                           List<VersionRef> dependencies, String actor, boolean first);
        List<Context> contexts(Actor actor);
        Set<Role> roles(Actor actor, UUID org, UUID ns);
        boolean owns(UUID org, UUID ns, UUID ws);
        List<Grant> grants(UUID org, UUID ns);
        Grant grant(UUID org, UUID ns, String group, Role role);
        void revoke(UUID id);

        Structure structure(UUID org, Kind kind, UUID id);
        Structure createStructure(UUID org, Kind kind, UUID id, String name, String description);
        Structure rename(Structure item, String name, String description);
        boolean removable(Structure item);
        void remove(Structure item);

        Page list(UUID ns, boolean catalogue, String search, String kind, String category, Set<String> connectors,
                  CatalogueQuery.Cursor after, int limit);
        List<Designs.Revision> revisions(UUID ns, UUID id, int before);
        DefinitionSummary summary(UUID ns, UUID id);
        List<Draft> drafts(Scope scope);
        Draft draft(Scope scope, String subject);
        Draft put(Scope scope, Draft draft, String actor);
        void discard(Scope scope, String subject);
        Preference preference(Scope scope, String actor);
        Preference prefer(Scope scope, String actor, String layout);
    }
}
