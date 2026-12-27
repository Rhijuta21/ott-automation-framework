using System;
using System.Linq;
using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.LibraryPulse.Controllers
{
    public class LibraryPulseStats
    {
        public int TotalTitles { get; set; }

        public double TotalRuntimeHours { get; set; }

        public double? AverageCommunityRating { get; set; }
    }

    [ApiController]
    [Authorize]
    [Route("LibraryPulse")]
    public class StatsController : ControllerBase
    {
        private readonly ILibraryManager _libraryManager;

        public StatsController(ILibraryManager libraryManager)
        {
            _libraryManager = libraryManager;
        }

        [HttpGet("Stats")]
        public ActionResult<LibraryPulseStats> GetStats()
        {
            var query = new InternalItemsQuery
            {
                IncludeItemTypes = new[] { BaseItemKind.Movie, BaseItemKind.Episode },
                IsVirtualItem = false,
                Recursive = true,
            };

            var items = _libraryManager.GetItemList(query);

            var totalTicks = items.Sum(i => i.RunTimeTicks ?? 0);
            var ratings = items.Where(i => i.CommunityRating.HasValue).Select(i => (double)i.CommunityRating!.Value).ToList();

            var stats = new LibraryPulseStats
            {
                TotalTitles = items.Count,
                TotalRuntimeHours = Math.Round(TimeSpan.FromTicks(totalTicks).TotalHours, 1),
                AverageCommunityRating = ratings.Count > 0 ? Math.Round(ratings.Average(), 2) : null,
            };

            return Ok(stats);
        }
    }
}
