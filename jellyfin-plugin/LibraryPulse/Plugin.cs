using System;
using System.Collections.Generic;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;

namespace Jellyfin.Plugin.LibraryPulse
{
    public class Plugin : BasePlugin<BasePluginConfiguration>, IHasWebPages
    {
        public override string Name => "Library Pulse";

        public override Guid Id => Guid.Parse("c3a1b1a0-6e3f-4e4a-9a1e-6a5e0c9f1b20");

        public override string Description =>
            "Read-only library size, runtime, and rating summary on its own dashboard page.";

        public Plugin(IApplicationPaths applicationPaths, IXmlSerializer xmlSerializer)
            : base(applicationPaths, xmlSerializer)
        {
        }

        public IEnumerable<PluginPageInfo> GetPages()
        {
            return new[]
            {
                new PluginPageInfo
                {
                    Name = "LibraryPulse",
                    DisplayName = "Library Pulse",
                    EnableInMainMenu = true,
                    EmbeddedResourcePath = GetType().Namespace + ".Web.dashboard.html"
                }
            };
        }
    }
}
